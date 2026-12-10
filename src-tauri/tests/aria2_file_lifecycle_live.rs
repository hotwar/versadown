#![cfg(any(windows, target_os = "macos", target_os = "linux"))]

//! Real-engine BT lifecycle proof without trackers, peers, or external content.
//! Each file occupies a complete piece, so selecting B never needs bytes in A.
use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde_json::{json, Value};
use sha1::{Digest, Sha1};
use std::{collections::BTreeMap, path::PathBuf, sync::{Arc, Mutex}, time::Duration};
use tokio::time::{timeout_at, Instant};
use uuid::Uuid;
use versadown_lib::{
    aria2::{Aria2Api, Aria2GlobalStat, Aria2LaunchConfig, Aria2Process, Aria2RpcClient, Aria2Status, EventSink, RpcCall},
    engine_binary::EngineBinary,
    list_queue_tasks_for_scope, Aria2Settings, BtFileAction, BtFileScope, DownloadService,
    DownloadTask, NewTask, TaskStatus, TaskStore, UriSubmissionOptions,
};

const PIECE_LENGTH: usize = 16 * 1024;
const ROOT_NAME: &str = "IsolatedBT";
const A_PATH: &str = "Ready/a.bin";
const B_PATH: &str = "Pending/b.bin";
const DEADLINE: Duration = Duration::from_secs(10);
const POLL: Duration = Duration::from_millis(50);
// A BT engine may own a fixed peer-listening port even with discovery off.
static ENGINE_GATE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

fn bencode_bytes(output: &mut Vec<u8>, bytes: &[u8]) {
    output.extend_from_slice(format!("{}:", bytes.len()).as_bytes());
    output.extend_from_slice(bytes);
}

fn bencode_integer(output: &mut Vec<u8>, integer: usize) {
    output.extend_from_slice(format!("i{integer}e").as_bytes());
}

fn isolated_torrent() -> Vec<u8> {
    let mut info = vec![b'd'];
    bencode_bytes(&mut info, b"files");
    info.push(b'l');
    for path in [A_PATH, B_PATH] {
        info.push(b'd');
        bencode_bytes(&mut info, b"length");
        bencode_integer(&mut info, PIECE_LENGTH);
        bencode_bytes(&mut info, b"path");
        info.push(b'l');
        for component in path.split('/') {
            bencode_bytes(&mut info, component.as_bytes());
        }
        info.extend_from_slice(b"ee");
    }
    info.push(b'e');
    bencode_bytes(&mut info, b"name");
    bencode_bytes(&mut info, ROOT_NAME.as_bytes());
    bencode_bytes(&mut info, b"piece length");
    bencode_integer(&mut info, PIECE_LENGTH);
    bencode_bytes(&mut info, b"pieces");
    let mut hashes = Sha1::digest(vec![b'A'; PIECE_LENGTH]).to_vec();
    hashes.extend_from_slice(&Sha1::digest(vec![b'B'; PIECE_LENGTH]));
    bencode_bytes(&mut info, &hashes);
    bencode_bytes(&mut info, b"private");
    bencode_integer(&mut info, 1);
    info.push(b'e');

    let mut torrent = vec![b'd'];
    bencode_bytes(&mut torrent, b"info");
    torrent.extend_from_slice(&info);
    torrent.push(b'e');
    // Intentionally no announce/announce-list, nodes, url-list or httpseeds.
    torrent
}

struct Events {
    store: Arc<TaskStore>,
    tasks: Mutex<Vec<Value>>,
}

impl EventSink for Events {
    fn task_updated(&self, task: &DownloadTask) {
        let queue = list_queue_tasks_for_scope(&self.store, None).unwrap();
        let payload = queue.into_iter().find(|item| item.id == task.id.to_string()).unwrap();
        self.tasks.lock().unwrap().push(serde_json::to_value(payload).unwrap());
    }

    fn global_stat_updated(&self, _: &Aria2GlobalStat) {}
}

struct BtFixture {
    process: Aria2Process,
    client: Aria2RpcClient,
    service: DownloadService,
    store: Arc<TaskStore>,
    events: Arc<Events>,
    task_id: Uuid,
    output_directory: PathBuf,
    _root: tempfile::TempDir,
}

impl BtFixture {
    async fn start(stop_after_complete: bool) -> Self {
        let root = tempfile::tempdir().unwrap();
        let output_directory = root.path().join("downloads");
        let a_path = output_directory.join(ROOT_NAME).join(A_PATH);
        std::fs::create_dir_all(a_path.parent().unwrap()).unwrap();
        std::fs::write(&a_path, vec![b'A'; PIECE_LENGTH]).unwrap();
        assert!(!output_directory.join(ROOT_NAME).join(B_PATH).exists());

        let torrent = isolated_torrent();
        let source = root.path().join("local-proof.torrent");
        std::fs::write(&source, &torrent).unwrap();
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let mut aria2 = Aria2Settings::default();
        aria2.rpc_port = listener.local_addr().unwrap().port();
        aria2.rpc_token = format!("bt-live-test-{}", Uuid::new_v4());
        drop(listener);
        let manifest = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let binary = EngineBinary::for_current_target().unwrap().resolve(&manifest, &manifest).unwrap();
        let config = Aria2LaunchConfig {
            binary,
            data_dir: root.path().join("engine"),
            download_dir: output_directory.clone(),
            parent_pid: std::process::id(),
            peer_discovery: false,
            aria2,
        };
        let (process, client) = Aria2Process::start(config).await.unwrap();
        let store = Arc::new(TaskStore::open_path(&root.path().join("tasks.sqlite")).unwrap());
        let events = Arc::new(Events { store: store.clone(), tasks: Mutex::new(Vec::new()) });
        let service = DownloadService::new(Arc::new(client.clone()), store.clone()).with_events(events.clone());
        let task = store.create(NewTask {
            source: source.to_string_lossy().into_owned(),
            name: "local-proof.torrent".into(),
            kind: "torrent".into(),
            is_private: false,
        }).unwrap();
        // Construct the guard before the first job RPC: any assertion below
        // still terminates only this fixture's process before TempDir removal.
        let fixture = Self {
            process, client, service, store, events, task_id: task.id,
            output_directory, _root: root,
        };
        fixture.service.submit_torrent(task.id, STANDARD.encode(torrent), vec![], BTreeMap::from([
            ("dir".into(), fixture.output_directory.to_string_lossy().into_owned()),
            ("all-proxy".into(), String::new()),
            ("file-allocation".into(), "none".into()),
            // Terminal cases stop after A completes. The seeding case keeps
            // A active explicitly; this isolated test never reaches a seed ratio.
            ("seed-time".into(), if stop_after_complete { "0" } else { "60" }.into()),
        ])).await.unwrap();
        fixture
    }

    fn task(&self) -> DownloadTask {
        self.store.find(self.task_id).unwrap()
    }

    fn payload(&self) -> Value {
        let queue = list_queue_tasks_for_scope(&self.store, None).unwrap();
        let task = queue.into_iter().find(|task| task.id == self.task_id.to_string()).unwrap();
        serde_json::to_value(task).unwrap()
    }

    fn file(&self, index: u32) -> Value {
        self.payload()["files"].as_array().unwrap().iter()
            .find(|file| file["index"] == index).unwrap().clone()
    }

    fn assert_intent(&self, index: u32, intent: &str) {
        assert_eq!(self.file(index)["intent"], intent, "file {index}: {}", self.payload());
    }

    fn assert_payload_and_events(&self) {
        let payload = self.payload();
        let events = self.events.tasks.lock().unwrap();
        let event = events.last().expect("changed task must emit its durable state");
        assert_eq!(event["files"], payload["files"]);
        assert_eq!(event["status"], payload["status"]);
        for (index, relative) in [(1, A_PATH), (2, B_PATH)] {
            let file = self.file(index);
            assert_eq!(file["resource_relative_path"], relative);
            assert_eq!(PathBuf::from(file["path"].as_str().unwrap()), self.output_directory.join(ROOT_NAME).join(relative));
        }
        assert_eq!(std::fs::read(self.output_directory.join(ROOT_NAME).join(A_PATH)).unwrap(), vec![b'A'; PIECE_LENGTH]);
    }

    async fn confirm(&self, indices: Vec<u32>) {
        self.service.select_files_with_options(self.task_id, indices, UriSubmissionOptions {
            directory: Some(self.output_directory.clone()), ..Default::default()
        }).await.unwrap();
    }

    async fn control(&self, scope: BtFileScope, action: BtFileAction) -> DownloadTask {
        self.service.control_bt_files(self.task_id, scope, action).await.unwrap()
    }

    async fn wait_task(&self, predicate: impl Fn(&DownloadTask) -> bool) -> DownloadTask {
        let deadline = Instant::now() + DEADLINE;
        loop {
            let task = timeout_at(deadline, self.service.reconcile_task(self.task_id)).await
                .unwrap_or_else(|_| panic!("task reconciliation exceeded BT fixture deadline: {}", self.payload())).unwrap();
            assert_ne!(task.status, TaskStatus::Failed, "BT task failed: {:?}", task.error);
            if predicate(&task) { return task; }
            assert!(Instant::now() < deadline, "BT task deadline: {:?}; files={}", task, self.payload()["files"]);
            tokio::time::sleep_until((Instant::now() + POLL).min(deadline)).await;
        }
    }

    async fn wait_engine(&self, gid: &str, predicate: impl Fn(&Aria2Status) -> bool) -> Aria2Status {
        let deadline = Instant::now() + DEADLINE;
        loop {
            let status = timeout_at(deadline, self.client.tell_status(gid)).await
                .expect("engine status exceeded BT fixture deadline").unwrap();
            assert_ne!(status.status, "error", "BT engine failed: {:?}", status.error_message);
            if predicate(&status) { return status; }
            assert!(Instant::now() < deadline, "BT engine deadline: {:?}", status);
            tokio::time::sleep_until((Instant::now() + POLL).min(deadline)).await;
        }
    }

    async fn assert_selected(&self, expected: &[u32]) {
        let gid = self.task().aria_gid.unwrap();
        let status = self.wait_engine(&gid, |status| {
            status.files.iter().filter(|file| file.selected == "true")
                .map(|file| file.index.parse::<u32>().unwrap()).collect::<Vec<_>>() == expected
        }).await;
        assert_eq!(status.dir.as_deref(), self.output_directory.to_str());
        let mut replies = self.client.multicall(vec![RpcCall::new("aria2.getFiles", vec![json!(gid)])]).await.unwrap();
        let files = replies.pop().unwrap().unwrap();
        let selected = files.as_array().unwrap().iter()
            .filter(|file| file["selected"] == "true")
            .map(|file| file["index"].as_str().unwrap().parse::<u32>().unwrap())
            .collect::<Vec<_>>();
        assert_eq!(selected, expected, "getFiles and tellStatus must agree");
    }

    async fn shutdown(&mut self) {
        let deadline = Instant::now() + Duration::from_secs(5);
        timeout_at(deadline, self.client.save_session()).await.unwrap().unwrap();
        timeout_at(deadline, self.client.shutdown()).await.unwrap().unwrap();
        assert!(self.process.wait_for_exit(deadline.saturating_duration_since(Instant::now())).await.unwrap());
    }
}

impl Drop for BtFixture {
    fn drop(&mut self) {
        let _ = self.process.terminate_fallback();
    }
}

#[tokio::test]
async fn live_bt_paused_file_survives_selected_subset_completion_and_resumes_in_place() {
    let _guard = ENGINE_GATE.lock().await;
    let mut fixture = BtFixture::start(true).await;
    fixture.confirm(vec![1, 2]).await;
    fixture.wait_task(|task| task.completed_length == PIECE_LENGTH as u64 && task.status == TaskStatus::Downloading).await;
    let original_gid = fixture.task().aria_gid.unwrap();

    fixture.control(BtFileScope::Indices(vec![2]), BtFileAction::Pause).await;
    fixture.assert_intent(2, "paused");
    fixture.assert_selected(&[1]).await;
    let status = fixture.client.tell_status(&original_gid).await.unwrap();
    if status.status == "paused" {
        // Exercise a real terminal selected-subset snapshot even if the app
        // deliberately paused the engine because no unfinished included file
        // remains. Only A is selected and its bytes are already present.
        fixture.client.unpause(&original_gid).await.unwrap();
    }
    fixture.wait_engine(&original_gid, |status| status.status == "complete").await;
    let paused = fixture.wait_task(|task| task.status == TaskStatus::Paused).await;
    assert_eq!(paused.total_length, Some((PIECE_LENGTH * 2) as u64));
    assert_eq!(paused.completed_length, PIECE_LENGTH as u64);
    assert!(paused.completed_at.is_none());
    assert!(list_queue_tasks_for_scope(&fixture.store, Some("terminal")).unwrap().is_empty());
    fixture.assert_payload_and_events();

    let resumed = fixture.control(BtFileScope::Indices(vec![2]), BtFileAction::Resume).await;
    assert_eq!(resumed.id, fixture.task_id);
    assert!(resumed.completed_at.is_none());
    let running = fixture.wait_task(|task| task.status == TaskStatus::Downloading).await;
    assert_ne!(running.aria_gid.as_deref(), Some(original_gid.as_str()));
    fixture.assert_intent(2, "included");
    fixture.assert_selected(&[2]).await;
    fixture.assert_payload_and_events();
    fixture.shutdown().await;
}

#[tokio::test]
async fn live_bt_completed_task_reincludes_missing_file_and_respects_all_and_partial_scopes() {
    let _guard = ENGINE_GATE.lock().await;
    let mut fixture = BtFixture::start(true).await;
    fixture.confirm(vec![1]).await;
    let completed = fixture.wait_task(|task| task.status == TaskStatus::Completed).await;
    let completed_gid = completed.aria_gid.unwrap();
    fixture.wait_engine(&completed_gid, |status| status.status == "complete").await;
    assert!(completed.completed_at.is_some());
    fixture.assert_intent(2, "excluded");
    fixture.assert_payload_and_events();

    fixture.control(BtFileScope::Indices(vec![2]), BtFileAction::Resume).await;
    let running = fixture.wait_task(|task| task.status == TaskStatus::Downloading).await;
    assert_eq!(running.id, fixture.task_id);
    assert_ne!(running.aria_gid.as_deref(), Some(completed_gid.as_str()));
    assert!(running.completed_at.is_none());
    fixture.assert_selected(&[2]).await;
    fixture.assert_intent(2, "included");

    fixture.control(BtFileScope::All, BtFileAction::Pause).await;
    fixture.wait_task(|task| task.status == TaskStatus::Paused).await;
    fixture.assert_intent(2, "paused");
    if let Some(gid) = fixture.task().aria_gid {
        fixture.wait_engine(&gid, |status| matches!(status.status.as_str(), "paused" | "complete")).await;
    }
    fixture.assert_payload_and_events();

    fixture.control(BtFileScope::All, BtFileAction::Exclude).await;
    assert_ne!(fixture.task().status, TaskStatus::Completed, "excluding everything is not 0/0 completion");
    fixture.assert_intent(1, "excluded");
    fixture.assert_intent(2, "excluded");
    fixture.assert_payload_and_events();

    fixture.control(BtFileScope::Indices(vec![2]), BtFileAction::Resume).await;
    let partial = fixture.wait_task(|task| task.status == TaskStatus::Downloading).await;
    assert_eq!(partial.total_length, Some(PIECE_LENGTH as u64));
    assert_eq!(partial.completed_length, 0);
    assert_eq!(fixture.file(2)["completed_length"], 0);
    fixture.assert_intent(1, "excluded");
    fixture.assert_intent(2, "included");
    fixture.assert_selected(&[2]).await;
    fixture.assert_payload_and_events();
    fixture.shutdown().await;
}

#[tokio::test]
async fn live_bt_active_seeding_reincludes_missing_file_without_false_completion() {
    let _guard = ENGINE_GATE.lock().await;
    let mut fixture = BtFixture::start(false).await;
    fixture.confirm(vec![1]).await;
    let completed = fixture.wait_task(|task| task.status == TaskStatus::Completed).await;
    let seeding_gid = completed.aria_gid.unwrap();
    fixture.wait_engine(&seeding_gid, |status| status.status == "active").await;
    fixture.assert_selected(&[1]).await;
    fixture.assert_intent(2, "excluded");
    assert!(completed.completed_at.is_some());

    fixture.control(BtFileScope::Indices(vec![2]), BtFileAction::Resume).await;
    let running = fixture.wait_task(|task| task.status == TaskStatus::Downloading
        && task.completed_length == PIECE_LENGTH as u64).await;
    assert_eq!(running.id, fixture.task_id);
    assert_ne!(running.aria_gid.as_deref(), Some(seeding_gid.as_str()));
    assert_eq!(running.total_length, Some((PIECE_LENGTH * 2) as u64));
    assert_eq!(running.completed_length, PIECE_LENGTH as u64);
    assert!(running.completed_at.is_none());
    fixture.assert_intent(2, "included");
    fixture.assert_selected(&[2]).await;
    assert_eq!(fixture.file(2)["completed_length"], 0);
    fixture.assert_payload_and_events();
    fixture.shutdown().await;
}
