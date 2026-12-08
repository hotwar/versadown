use super::*;
use crate::{BtFileIntent, aria2::TransferFile};

#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BtFileAction { Pause, Resume, Exclude }

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum BtFileScope { All, Indices(Vec<u32>) }

impl DownloadService {
    pub async fn control_bt_files(&self, task_id: Uuid, scope: BtFileScope, action: BtFileAction)
        -> Result<DownloadTask, DownloadServiceError>
    {
        self.control_bt_files_with_retry(task_id, scope, action, false).await
    }

    /// Only an explicit whole-task retry can reopen a cancelled lifecycle.
    pub async fn retry_bt_task(&self, task_id: Uuid) -> Result<DownloadTask, DownloadServiceError> {
        self.control_bt_files_with_retry(task_id, BtFileScope::All, BtFileAction::Resume, true).await
    }

    async fn control_bt_files_with_retry(&self, task_id: Uuid, scope: BtFileScope, action: BtFileAction,
        explicit_retry: bool) -> Result<DownloadTask, DownloadServiceError>
    {
        // File IO must not block every transfer's synchronization. Revalidate
        // the source and task after acquiring the shared operation gate.
        let expected = self.store.find(task_id)?;
        self.ensure_accepting()?;
        if !matches!(expected.kind.as_str(), "magnet" | "torrent")
            || matches!(expected.status, TaskStatus::Recycled | TaskStatus::Draft)
            || (expected.status == TaskStatus::Cancelled && !explicit_retry)
            || !self.store.selection_confirmed(task_id)?
        { return Err(DownloadServiceError::BtFileControl("download.error.btFileOperationUnavailable")); }
        let torrent = if expected.kind == "torrent" && action == BtFileAction::Resume {
            Some(crate::downloader::load_torrent_base64(&expected.source).await)
        } else { None };
        // Preserve whole-task pause responsiveness while a poll owns the gate.
        // Only All may interrupt the GID; a leaf pause must not stop siblings.
        if action == BtFileAction::Pause && matches!(scope, BtFileScope::All) {
            if let Some(gid) = expected.aria_gid.as_deref() { let _ = self.api().force_pause(gid).await; }
        }
        let _guard = self.operation.lock().await;
        self.ensure_accepting()?;
        let mut task = self.store.find(task_id)?;
        if task.source != expected.source || !matches!(task.kind.as_str(), "magnet" | "torrent")
            || matches!(task.status, TaskStatus::Recycled | TaskStatus::Draft)
            || (task.status == TaskStatus::Cancelled && !explicit_retry)
            || !self.store.selection_confirmed(task_id)?
        { return Err(DownloadServiceError::BtFileControl("download.error.btFileOperationUnavailable")); }
        let files = self.store.files(task_id)?;
        let indices = match &scope {
            BtFileScope::All => files.iter().map(|file| file.index).collect::<BTreeSet<_>>(),
            BtFileScope::Indices(indices) => indices.iter().copied().collect(),
        };
        if indices.is_empty() || indices.iter().any(|index| !files.iter().any(|file| file.index == *index)) {
            return Err(DownloadServiceError::BtFileControl("download.error.btFileOperationUnavailable"));
        }
        let mut intents = self.bt_intents_for(&task, &files)?;
        if action == BtFileAction::Resume && matches!(task.status, TaskStatus::Paused | TaskStatus::Completed | TaskStatus::Failed) && !matches!(scope, BtFileScope::All) {
            for (index, intent) in &mut intents {
                if !indices.contains(index) && *intent == BtFileIntent::Included { *intent = BtFileIntent::Paused; }
            }
        }
        for index in &indices {
            let intent = intents.get_mut(index).expect("validated file index");
            if matches!(scope, BtFileScope::All) && *intent == BtFileIntent::Excluded && action != BtFileAction::Exclude { continue; }
            *intent = match action { BtFileAction::Pause => BtFileIntent::Paused,
                BtFileAction::Resume => BtFileIntent::Included, BtFileAction::Exclude => BtFileIntent::Excluded };
        }
        let selected = included_indices(&intents);
        let mut status = if let Some(gid) = task.aria_gid.as_deref() {
            match self.tell_status_for_task(task_id, gid).await {
                Ok(status) => Some(status),
                // An explicit RPC rejection alone does not prove absence. A
                // successful full enumeration does; transport failures propagate.
                Err(Aria2Error::Rpc(_)) => Self::native_statuses(self.api().as_ref()).await?
                    .into_iter().find(|status| status.gid == gid),
                Err(error) => return Err(error.into()),
            }
        } else { None };
        if status.as_ref().is_some_and(|status| !status.followed_by.is_empty()) {
            task = self.reconcile_task_unlocked(task_id).await?;
            status = Some(self.tell_status_for_task(task_id, task.aria_gid.as_deref().ok_or(DownloadServiceError::MissingGid(task_id))?).await?);
        }
        let remaining_selected = files.iter().any(|file| selected.contains(&file.index) && file.completed_length < file.length);
        if explicit_retry && task.status == TaskStatus::Cancelled && selected.is_empty() {
            if let Some(status) = status {
                self.retire_bt_gid(&status).await?;
            }
            let detached = self.store.detach_bt_for_continuation(task_id)?;
            self.store.set_bt_file_intents(task_id, &intents)?;
            return self.project_bt_without_engine(detached);
        }
        let cancelled_retry = explicit_retry && task.status == TaskStatus::Cancelled;
        let needs_new_job = action == BtFileAction::Resume && (remaining_selected || (cancelled_retry && !selected.is_empty()))
            && (cancelled_retry || task.status == TaskStatus::Completed || status.as_ref().is_none_or(|status| !matches!(status.status.as_str(), "active" | "waiting" | "paused")));
        if needs_new_job {
            return self.reopen_bt_unlocked(task, files, intents, status, torrent).await;
        }
        if let Some(status) = &status {
            let live = matches!(status.status.as_str(), "active" | "waiting" | "paused");
            let metadata = task.kind == "magnet" && task.metadata_gid.as_deref() == Some(&status.gid)
                && status.bittorrent.as_ref().and_then(|bt| bt.file_selection_state.as_deref()) != Some("awaiting")
                && status.files.is_empty();
            if selected.is_empty() {
                if live && status.status != "paused" { self.api().force_pause(&status.gid).await?; }
            } else if live && !metadata {
                self.api().change_option(&status.gid, BTreeMap::from([
                    ("select-file".into(), selection_text(&selected))
                ])).await?;
            }
            // Acknowledged engine selection precedes durable intent. Persist
            // before unpause: its failure must not restore an obsolete selection.
            self.store.set_bt_file_intents(task_id, &intents)?;
            self.store.confirm_selection(task_id)?;
            if action == BtFileAction::Resume && !selected.is_empty() && live && status.status == "paused" {
                if let Err(error) = self.unpause_gid(&status.gid).await {
                    let _ = self.reconcile_task_unlocked(task_id).await;
                    return Err(error);
                }
            }
            return self.reconcile_task_unlocked(task_id).await;
        }
        self.store.set_bt_file_intents(task_id, &intents)?;
        self.project_bt_without_engine(task)
    }

    pub(super) fn bt_intents_for(&self, task: &DownloadTask, files: &[TransferFile])
        -> Result<BTreeMap<u32, BtFileIntent>, StoreError>
    {
        let mut intents = self.store.bt_file_intents(task.id)?;
        for file in files {
            intents.entry(file.index).or_insert(if !file.selected { BtFileIntent::Excluded }
                else if task.status == TaskStatus::Paused { BtFileIntent::Paused } else { BtFileIntent::Included });
        }
        Ok(intents)
    }

    pub(super) fn bt_selected_indices(&self, id: Uuid) -> Result<Vec<u32>, StoreError> {
        let intents = self.store.bt_file_intents(id)?;
        if intents.is_empty() { return Ok(self.store.files(id)?.into_iter().filter(|file| file.selected).map(|file| file.index).collect()); }
        Ok(included_indices(&intents))
    }

    pub(super) fn persist_bt_selection(&self, id: Uuid, selected: &[u32]) -> Result<(), StoreError> {
        let intents = self.store.files(id)?.into_iter().map(|file| (file.index,
            if selected.contains(&file.index) { BtFileIntent::Included } else { BtFileIntent::Excluded })).collect();
        self.store.set_bt_file_intents(id, &intents)
    }

    async fn reopen_bt_unlocked(&self, task: DownloadTask, previous_files: Vec<TransferFile>,
        intents: BTreeMap<u32, BtFileIntent>, status: Option<Aria2Status>,
        torrent: Option<Result<String, crate::DownloadError>>,
    ) -> Result<DownloadTask, DownloadServiceError> {
        let previous_context = self.store.task_path_context(task.id)?;
        let previous_intents = self.bt_intents_for(&task, &previous_files)?;
        let directory = previous_context.output_directory.clone()
            .map(PathBuf::from).filter(|path| path.is_absolute())
            .ok_or(DownloadServiceError::BtFileControl("download.error.btDirectoryUnavailable"))?;
        let torrent = if task.kind == "torrent" {
            Some(torrent.and_then(Result::ok)
                .ok_or(DownloadServiceError::BtFileControl("download.error.btSourceUnavailable"))?)
        } else { None };
        if let Some(status) = status {
            self.retire_bt_gid(&status).await?;
        }
        let detached = self.store.detach_bt_for_continuation(task.id)?;
        self.store.set_bt_file_intents(task.id, &intents)?;
        let selected = included_indices(&intents);
        // Keep this compatibility column coherent for the existing delayed
        // metadata confirmation path; snapshots never own the intent table.
        self.store.set_file_selection(task.id, &selected)?;
        let options = UriSubmissionOptions { directory: Some(directory.clone()), continue_download: true,
            proxy: crate::network_proxy::published_task_route(task.network)
                .map_err(|_| DownloadServiceError::InvalidUriOption("proxy"))?, ..Default::default() };
        let result = async { if let Some(torrent) = torrent {
            let mut aria_options = options.clone().into_aria2_options()?;
            aria_options.insert("auto-file-renaming".into(), "false".into());
            let prepared = self.submit_torrent_unlocked(task.id, torrent, vec![], aria_options, true).await;
            match prepared {
                Ok(prepared) => {
                    let current_files = self.store.files(task.id)?;
                    if !bt_files_match(&previous_files, &current_files, &directory) {
                        if let Some(gid) = prepared.aria_gid.as_deref() {
                            // The replacement was admitted paused. Retire its
                            // identity even on RPC failure so reconciliation
                            // retries cleanup instead of overwriting our manifest.
                            let _ = self.api().force_remove(gid).await;
                            self.store.detach_bt_for_continuation(task.id)?;
                        }
                        self.store.restore_bt_manifest(task.id, &previous_files, &previous_intents, &previous_context)?;
                        Err(DownloadServiceError::BtFileControl("download.error.btFilesChanged"))
                    } else {
                        self.store.set_bt_file_intents(task.id, &intents)?;
                        self.store.confirm_selection(task.id)?;
                        let gid = prepared.aria_gid.as_deref().ok_or(DownloadServiceError::MissingGid(task.id))?;
                        self.api().change_option(gid, BTreeMap::from([("select-file".into(), selection_text(&selected))])).await?;
                        self.unpause_gid(gid).await?;
                        self.reconcile_task_unlocked(task.id).await
                    }
                }
                Err(error) => Err(error),
            }
        } else {
            self.prepare_magnet_unlocked(task.id, detached.source, options).await
        }}.await;
        match result {
            Ok(task) => Ok(task),
            Err(error) => {
                // Keep the task and all local bytes visible and retryable.
                if let Ok(mut current) = self.store.find(task.id) {
                    let _ = self.store.confirm_selection(task.id);
                    current.status = TaskStatus::Paused;
                    current.error = Some(error.to_string());
                    current.download_speed = 0;
                    current.upload_speed = 0;
                    if let Ok(saved) = self.store.apply_transfer_snapshot(current) { let _ = self.publish_task(&saved); }
                }
                Err(error)
            }
        }
    }

    async fn retire_bt_gid(&self, status: &Aria2Status) -> Result<(), DownloadServiceError> {
        if matches!(status.status.as_str(), "active" | "waiting" | "paused") {
            // aria2-next's forceRemove also drops the result. A second
            // removeDownloadResult would reject an already retired job.
            self.api().force_remove(&status.gid).await?;
        } else {
            self.api().remove_download_result(&status.gid).await?;
        }
        Ok(())
    }

    pub(super) fn project_bt_without_engine(&self, mut task: DownloadTask) -> Result<DownloadTask, DownloadServiceError> {
        task.status = TaskStatus::Paused;
        task.download_speed = 0;
        task.upload_speed = 0;
        let files = self.store.files(task.id)?;
        self.project_bt_intent(&mut task, &files)?;
        let saved = self.store.apply_transfer_snapshot(task)?;
        self.publish_task(&saved)?;
        Ok(saved)
    }

    /// A paused file remains wanted even though aria2's selected subset omits
    /// it. Persist application totals/status before publishing or filtering.
    pub(super) fn project_bt_intent(&self, task: &mut DownloadTask, files: &[TransferFile]) -> Result<(), StoreError> {
        if !matches!(task.kind.as_str(), "magnet" | "torrent") || !self.store.selection_confirmed(task.id)? { return Ok(()); }
        let intents = self.store.bt_file_intents(task.id)?;
        if intents.is_empty() { return Ok(()); }
        let wanted = files.iter().filter(|file| intents.get(&file.index) != Some(&BtFileIntent::Excluded)).collect::<Vec<_>>();
        let total = wanted.iter().fold(0u64, |sum, file| sum.saturating_add(file.length));
        let completed = wanted.iter().fold(0u64, |sum, file| sum.saturating_add(file.completed_length.min(file.length)));
        let complete = !wanted.is_empty() && wanted.iter().all(|file| file.completed_length >= file.length);
        task.total_length = Some(total);
        task.completed_length = completed;
        task.progress = if total > 0 { ((completed as u128 * 100 / total as u128).min(100)) as u8 } else if complete { 100 } else { 0 };
        if matches!(task.status, TaskStatus::Cancelled | TaskStatus::Recycled | TaskStatus::Failed | TaskStatus::AwaitingUser) { return Ok(()); }
        if complete { task.status = TaskStatus::Completed; }
        else {
            let runnable = wanted.iter().any(|file| file.completed_length < file.length && intents.get(&file.index) == Some(&BtFileIntent::Included));
            if !runnable || matches!(task.status, TaskStatus::Completed | TaskStatus::Processing) { task.status = TaskStatus::Paused; }
            task.p2p_sharing = false;
            task.completed_at = None;
        }
        if task.status == TaskStatus::Paused { task.download_speed = 0; task.eta_seconds = None; }
        if wanted.iter().any(|file| file.completed_length < file.length && intents.get(&file.index) == Some(&BtFileIntent::Paused)) { task.eta_seconds = None; }
        Ok(())
    }

    pub(super) fn bt_completed_observation(&self, task: &DownloadTask, snapshot: &TransferSnapshot)
        -> Result<Option<DownloadTask>, StoreError>
    {
        if task.status != TaskStatus::Completed || !matches!(task.kind.as_str(), "magnet" | "torrent")
            || snapshot.files.is_empty() || self.store.bt_file_intents(task.id)?.is_empty()
        { return Ok(None); }
        let mut files = self.store.files(task.id)?.into_iter().map(|file| (file.index,file)).collect::<BTreeMap<_,_>>();
        for file in &snapshot.files { files.insert(file.index,file.clone()); }
        let mut observed = task.clone();
        observed.status = if snapshot_is_completed_for_task(task,snapshot) { TaskStatus::Completed } else { snapshot.status };
        observed.total_length = snapshot.total_length;
        observed.completed_length = snapshot.completed_length;
        observed.progress = snapshot.progress_percent.unwrap_or(0);
        self.project_bt_intent(&mut observed,&files.into_values().collect::<Vec<_>>())?;
        Ok(Some(observed))
    }
}

fn included_indices(intents: &BTreeMap<u32, BtFileIntent>) -> Vec<u32> {
    intents.iter().filter_map(|(index, intent)| (*intent == BtFileIntent::Included).then_some(*index)).collect()
}

fn selection_text(indices: &[u32]) -> String { indices.iter().map(u32::to_string).collect::<Vec<_>>().join(",") }

fn bt_files_match(previous: &[TransferFile], current: &[TransferFile], directory: &Path) -> bool {
    let key = |path: &str| crate::task_paths::relative_to_output(path, &directory.to_string_lossy())
        .unwrap_or_else(|| path.replace('\\', "/"));
    previous.len() == current.len() && previous.iter().all(|old| current.iter().any(|new|
        old.index == new.index && old.length == new.length && key(&old.path) == key(&new.path)))
}
