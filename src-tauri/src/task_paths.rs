//! Queue-only resource paths. Actual engine paths remain unchanged for file IO.
use crate::{models::QueueFilePayload, store::TaskPathContext, StoreError, TaskStore};
use uuid::Uuid;

struct AbsolutePath {
    root: String,
    parts: Vec<String>,
    windows: bool,
}

impl AbsolutePath {
    fn parse(path: &str) -> Option<Self> {
        let bytes = path.as_bytes();
        let drive = bytes.len() >= 3 && bytes[0].is_ascii_alphabetic()
            && bytes[1] == b':' && matches!(bytes[2], b'/' | b'\\');
        let unc = path.starts_with("\\\\") || path.starts_with("//");
        let windows = drive || unc;
        let normalized = if windows { path.replace('\\', "/") } else { path.to_owned() };
        let (root, suffix) = if drive {
            (normalized[..2].to_ascii_lowercase(), &normalized[3..])
        } else if unc {
            let mut parts = normalized[2..].splitn(3, '/');
            let server = parts.next().filter(|part| !part.is_empty())?;
            let share = parts.next().filter(|part| !part.is_empty())?;
            (format!("//{server}/{share}").to_lowercase(), parts.next().unwrap_or(""))
        } else if let Some(suffix) = normalized.strip_prefix('/') {
            ("/".into(), suffix)
        } else {
            return None;
        };
        let parts = suffix.split('/').filter(|part| !part.is_empty()).map(str::to_owned).collect::<Vec<_>>();
        if parts.iter().any(|part| matches!(part.as_str(), "." | "..")) { return None; }
        Some(Self { root, parts, windows })
    }
}

fn same_component(a: &str, b: &str, windows: bool) -> bool {
    if windows { a.to_lowercase() == b.to_lowercase() } else { a == b }
}

/// Strip only an explicitly recorded absolute destination, at path boundaries.
/// This also handles Windows snapshots in platform-independent contract tests.
pub(crate) fn relative_to_output(path: &str, output_directory: &str) -> Option<String> {
    let path = AbsolutePath::parse(path)?;
    let base = AbsolutePath::parse(output_directory)?;
    if path.root != base.root || path.windows != base.windows || path.parts.len() <= base.parts.len()
        || !path.parts.iter().zip(&base.parts).all(|(a,b)| same_component(a,b,path.windows)) {
        return None;
    }
    Some(path.parts[base.parts.len()..].join("/"))
}

pub(crate) fn torrent_directory_name(name: &str, windows: bool) -> String {
    if !windows { return name.to_owned(); }
    name.chars().map(|character| {
        if character.is_control() || matches!(character, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') { '_' } else { character }
    }).collect::<String>().trim_end_matches([' ', '.']).to_owned()
}

fn resource_relative_path(path: &str, context: &TaskPathContext) -> String {
    let relative = context.output_directory.as_deref().and_then(|base| relative_to_output(path, base));
    if let Some(relative) = relative {
        if let (Some(root), Some((first, suffix))) = (context.resource_root.as_deref(), relative.split_once('/')) {
            let windows = AbsolutePath::parse(path).is_some_and(|path| path.windows);
            let root = torrent_directory_name(root, windows);
            if same_component(first, &root, windows) { return suffix.to_owned(); }
        }
        return relative;
    }
    // Missing historical context is not permission to infer a destination from
    // current preferences, the display name, or a common absolute-path prefix.
    path.rsplit(['/', '\\']).find(|part| !part.is_empty()).unwrap_or("").to_owned()
}

pub(crate) fn queue_file_payloads(store: &TaskStore, task_id: Uuid) -> Result<Vec<QueueFilePayload>, StoreError> {
    let task = store.find(task_id)?;
    Ok(queue_task_paths(store, &task)?.files)
}

#[derive(Default)]
pub(crate) struct QueueTaskPaths {
    pub output_directory: Option<String>,
    pub files: Vec<QueueFilePayload>,
}

pub(crate) fn queue_task_paths(store: &TaskStore, task: &crate::DownloadTask) -> Result<QueueTaskPaths, StoreError> {
    let context = store.task_path_context(task.id)?;
    let bt = matches!(task.kind.as_str(), "magnet" | "torrent");
    let intents = store.bt_file_intents(task.id)?;
    let files = store.files(task.id)?.into_iter().map(|file| QueueFilePayload {
        intent: bt.then(|| intents.get(&file.index).copied().unwrap_or(if file.selected {
            if task.status == crate::TaskStatus::Paused { crate::BtFileIntent::Paused } else { crate::BtFileIntent::Included }
        } else { crate::BtFileIntent::Excluded })),
        resource_relative_path: resource_relative_path(&file.path, &context), file,
    }).collect();
    Ok(QueueTaskPaths { output_directory: context.output_directory, files })
}

/// Only after the engine accepts a destination change may a pending preview
/// follow it. Preserve the entire suffix beneath the recorded old destination,
/// including repeated torrent-root names; never reconstruct it from task.name.
pub(crate) fn record_accepted_output_directory(
    store: &TaskStore, task: &crate::DownloadTask, directory: &str,
) -> Result<(), StoreError> {
    let context = store.task_path_context(task.id)?;
    if task.status == crate::TaskStatus::AwaitingUser
        && matches!(task.kind.as_str(), "magnet" | "torrent")
    {
        if let Some(previous) = context.output_directory.as_deref().filter(|previous| *previous != directory) {
            let rebased = store.files(task.id)?.into_iter().map(|file| {
                let relative = relative_to_output(&file.path, previous)?;
                let path = relative.split('/').fold(std::path::PathBuf::from(directory), |path, component| path.join(component));
                Some((file.index, path.to_string_lossy().into_owned(), file.length, file.completed_length, file.selected))
            }).collect::<Option<Vec<_>>>();
            if let Some(files) = rebased { store.upsert_files(task.id, &files)?; }
        }
    }
    store.record_task_path_context(task.id, Some(directory), None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn task_paths_use_destination_boundaries_and_metadata_root() {
        for (directory, root, path, expected) in [
            ("/Users/example/download", "root", "/Users/example/download/root/sub1/a.bin", "sub1/a.bin"),
            ("/root/download", "root", "/root/download/root/root/a.bin", "root/a.bin"),
            ("/download", "movie.mp4", "/download/movie.mp4", "movie.mp4"),
            ("/download", "root", "/download2/root/a.bin", "a.bin"),
            ("/download", "root", "/download/../private/a.bin", "a.bin"),
            (r"C:\Users\example\Downloads", "root", r"c:\users\example\downloads\root\sub\a.bin", "sub/a.bin"),
            (r"\\server\share\Downloads", "root", r"\\server\share\Downloads\root\sub\a.bin", "sub/a.bin"),
            (r"D:\Downloads", "root:release", r"D:\Downloads\root_release\sub\a.bin", "sub/a.bin"),
        ] {
            let context = TaskPathContext { output_directory: Some(directory.into()), resource_root: Some(root.into()) };
            assert_eq!(resource_relative_path(path, &context), expected, "{path}");
        }
    }

    #[test]
    fn task_paths_unknown_context_is_flat_and_preserves_actual_path() {
        assert_eq!(resource_relative_path("/Users/user/Downloads/root/a.bin", &TaskPathContext::default()), "a.bin");
        assert_eq!(resource_relative_path(r"D:\Downloads\root\a.bin", &TaskPathContext::default()), "a.bin");
        let store = TaskStore::open_in_memory().unwrap();
        let task = store.create(crate::NewTask { source: "magnet:?xt=urn:btih:0123456789012345678901234567890123456789".into(), name: "display name".into(), kind: "magnet".into(), is_private: false }).unwrap();
        let actual = "/saved/root/sub/a.bin";
        store.upsert_files(task.id, &[(1,actual.into(),10,0,true)]).unwrap();
        store.record_task_path_context(task.id, Some("/saved"), Some("root")).unwrap();
        let payload = queue_file_payloads(&store, task.id).unwrap();
        assert_eq!(payload[0].file.path, actual);
        assert_eq!(payload[0].resource_relative_path, "sub/a.bin");
    }

    #[test]
    fn task_paths_context_survives_restart_and_cascades_on_deletion() {
        let directory = tempfile::tempdir().unwrap();
        let database = directory.path().join("tasks.db");
        let task_id;
        {
            let store = TaskStore::open_path(&database).unwrap();
            let task = store.create(crate::NewTask::direct("https://example.test/a.bin")).unwrap();
            task_id = task.id;
            store.record_task_path_context(task.id, Some("/saved"), Some("root")).unwrap();
            store.record_task_path_context(task.id, Some("/chosen"), None).unwrap();
        }
        let store = TaskStore::open_path(&database).unwrap();
        assert_eq!(store.task_path_context(task_id).unwrap(), TaskPathContext {
            output_directory: Some("/chosen".into()), resource_root: Some("root".into()),
        });
        store.remove_task_record(task_id).unwrap();
        assert_eq!(store.task_path_context(task_id).unwrap(), TaskPathContext::default());
    }

    #[test]
    fn task_paths_pending_preview_relocation_uses_old_destination_not_display_name() {
        let directory = tempfile::tempdir().unwrap();
        let old = directory.path().join("root/old");
        let new = directory.path().join("chosen");
        let store = TaskStore::open_in_memory().unwrap();
        let task = store.create(crate::NewTask { source: "magnet:?xt=urn:btih:fixture".into(),
            name: "Edited name".into(), kind: "magnet".into(), is_private: false }).unwrap();
        let task = store.transition(task.id, crate::TaskStatus::AwaitingUser).unwrap();
        let path = old.join("root/root/a.bin").to_string_lossy().into_owned();
        store.upsert_files(task.id, &[(1, path.clone(), 10, 0, true)]).unwrap();
        // Old tasks without evidence do not get an invented physical location.
        record_accepted_output_directory(&store, &task, new.to_str().unwrap()).unwrap();
        assert_eq!(store.files(task.id).unwrap()[0].path, path);
        store.record_task_path_context(task.id, old.to_str(), Some("root")).unwrap();
        record_accepted_output_directory(&store, &task, new.to_str().unwrap()).unwrap();
        assert_eq!(std::path::Path::new(&store.files(task.id).unwrap()[0].path), new.join("root/root/a.bin"));
        assert_eq!(queue_file_payloads(&store, task.id).unwrap()[0].resource_relative_path, "root/a.bin");
    }
}
