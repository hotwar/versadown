#[path = "aria2_sync.rs"]
mod fixture;
use serde_json::{json, Value};
use std::{collections::BTreeSet, sync::{Arc, Mutex}};
use versadown_lib::{BtFileAction as Action, BtFileIntent as Intent, BtFileScope as Scope,
    DownloadService, NewTask, TaskStatus, TaskStore};

const MAGNET: &str = "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567";

struct Engine {
    gid: String, state: String, selection: BTreeSet<u32>, complete: [u64; 2],
    calls: Vec<Value>, reject_selection: bool, reject_resume: bool, pending_metadata: bool,
    changed_manifest: bool,
}

async fn setup(database: Option<&std::path::Path>) -> (Arc<TaskStore>, uuid::Uuid, Arc<DownloadService>, Arc<Mutex<Engine>>, tokio::task::JoinHandle<()>) {
    let engine = Arc::new(Mutex::new(Engine { gid: "old".into(), state: "active".into(),
        selection: [1,2].into(), complete: [0,0], calls: vec![], reject_selection: false, reject_resume: false,
        pending_metadata: false, changed_manifest: false }));
    let wire = engine.clone();
    let (client, server) = fixture::server(move |request| {
        let mut engine = wire.lock().unwrap();
        engine.calls.push(request.clone());
        match request["method"].as_str().unwrap() {
            "aria2.tellStatus" => {
                let mut status = fixture::status(&engine.gid, &engine.state,
                    engine.complete.iter().enumerate().filter(|(index,_)| engine.selection.contains(&(*index as u32 + 1))).map(|(_,bytes)|bytes).sum());
                status["dir"] = json!("/original-download");
                status["totalLength"] = json!((engine.selection.len() * 50).to_string());
                if engine.pending_metadata { status["files"] = json!([]); }
                else {
                    status["files"] = json!((0..2).map(|index| json!({"index":(index+1).to_string(),
                        "path":format!("/original-download/{}/{}.bin",if engine.changed_manifest && engine.gid == "new" { "replacement" } else { "bundle" },index+1), "length":if engine.changed_manifest && engine.gid == "new" && index == 1 { "60" } else { "50" },
                        "completedLength":engine.complete[index].to_string(),
                        "selected":engine.selection.contains(&(index as u32+1)).to_string()})).collect::<Vec<_>>());
                    if engine.gid == "new" && engine.state == "paused" {
                        status["bittorrent"] = json!({"info":{"name":if engine.changed_manifest { "replacement" } else { "bundle" }},"fileSelectionState":"awaiting"});
                    }
                }
                status
            }
            "aria2.changeOption" => {
                if engine.reject_selection { return json!(false); }
                if let Some(selection) = request["params"][2]["select-file"].as_str() {
                    assert!(!selection.is_empty(), "never send an empty select-file");
                    engine.selection = selection.split(',').map(|part| part.parse().unwrap()).collect();
                }
                json!("OK")
            }
            "aria2.forcePause" => { engine.state = "paused".into(); json!(engine.gid) }
            "aria2.unpause" => {
                if engine.reject_resume { return json!(false); }
                engine.state = "active".into(); json!(engine.gid)
            }
            "aria2.addUri" | "aria2.addTorrent" => {
                let options=if request["method"]=="aria2.addUri" { &request["params"][2] } else { &request["params"][3] };
                assert_eq!(options["dir"], "/original-download");
                assert_eq!(options["continue"], "true");
                assert_eq!(options["check-integrity"], "true");
                assert!(options.get("allow-overwrite").is_none());
                if request["method"]=="aria2.addTorrent" { assert_eq!(options["pause"],"true"); }
                engine.gid = "new".into(); engine.state = if engine.pending_metadata { "active" } else { "paused" }.into(); engine.selection = [1,2].into(); json!("new")
            }
            "aria2.removeDownloadResult" => json!("OK"),
            "aria2.forceRemove" => json!(engine.gid),
            method => panic!("unexpected method {method}"),
        }
    }).await;
    let store = Arc::new(match database { Some(path) => TaskStore::open_path(path).unwrap(), None => TaskStore::open_in_memory().unwrap() });
    let task = store.create(NewTask { source: MAGNET.into(), name: "bundle".into(), kind: "magnet".into(), is_private: false }).unwrap();
    store.bind_gid(task.id,"old").unwrap();
    store.upsert_files(task.id, &[(1,"/original-download/bundle/1.bin".into(),50,0,true),
        (2,"/original-download/bundle/2.bin".into(),50,0,true)]).unwrap();
    store.confirm_selection(task.id).unwrap();
    let service = Arc::new(DownloadService::new(Arc::new(client), store.clone()));
    service.reconcile_task(task.id).await.unwrap();
    (store,task.id,service,engine,server)
}

#[tokio::test]
async fn bt_file_control_scope_is_atomic_and_last_file_pause_is_valid() {
    let (store,id,service,engine,server) = setup(None).await;
    let (a,b) = tokio::join!(service.control_bt_files(id,Scope::Indices(vec![1]),Action::Pause),
        service.control_bt_files(id,Scope::Indices(vec![2]),Action::Exclude));
    a.unwrap(); b.unwrap();
    assert_eq!(store.bt_file_intents(id).unwrap(), [(1,Intent::Paused),(2,Intent::Excluded)].into());
    assert_eq!(store.find(id).unwrap().status,TaskStatus::Paused);
    assert_eq!(engine.lock().unwrap().state,"paused");
    service.control_bt_files(id,Scope::All,Action::Resume).await.unwrap();
    assert_eq!(engine.lock().unwrap().selection,[1].into());
    service.control_bt_files(id,Scope::All,Action::Pause).await.unwrap();
    service.control_bt_files(id,Scope::Indices(vec![2]),Action::Resume).await.unwrap();
    assert_eq!(store.bt_file_intents(id).unwrap(),[(1,Intent::Paused),(2,Intent::Included)].into());
    assert_eq!(engine.lock().unwrap().selection,[2].into());
    service.control_bt_files(id,Scope::All,Action::Exclude).await.unwrap();
    assert_eq!(store.find(id).unwrap().status,TaskStatus::Paused);
    assert_eq!(store.find(id).unwrap().progress,0);
    assert!(service.control_bt_files(id,Scope::Indices(vec![9]),Action::Resume).await.is_err());
    server.abort();
}

#[tokio::test]
async fn bt_file_control_complete_subset_stays_paused_and_reopens_same_task() {
    let (store,id,service,engine,server) = setup(None).await;
    service.control_bt_files(id,Scope::Indices(vec![2]),Action::Pause).await.unwrap();
    { let mut engine=engine.lock().unwrap(); engine.complete=[50,0]; engine.state="complete".into(); }
    let paused=service.reconcile_task(id).await.unwrap();
    assert_eq!(paused.status,TaskStatus::Paused);
    assert_eq!((paused.total_length,paused.completed_length,paused.progress),(Some(100),50,50));
    assert!(paused.completed_at.is_none());
    let resumed=service.control_bt_files(id,Scope::Indices(vec![2]),Action::Resume).await.unwrap();
    assert_eq!(resumed.id,id);
    assert_eq!(resumed.aria_gid.as_deref(),Some("new"));
    assert_eq!(resumed.status,TaskStatus::Downloading);
    assert_eq!(engine.lock().unwrap().selection,[2].into());
    assert!(store.was_engine_gid_deleted("old").unwrap());
    { let mut engine=engine.lock().unwrap();engine.complete=[50,50];engine.state="complete".into(); }
    for _ in 0..2 {
        let completed=service.reconcile_task(id).await.unwrap();
        assert_eq!(completed.status,TaskStatus::Completed);
        assert_eq!((completed.total_length,completed.completed_length),(Some(100),100));
        assert_eq!(completed.aria_gid.as_deref(),Some("new"));
        assert!(!store.was_engine_gid_deleted("new").unwrap());
    }
    server.abort();
}

#[tokio::test]
async fn bt_file_control_completed_parent_can_include_excluded_file_again() {
    let (store,id,service,engine,server)=setup(None).await;
    service.control_bt_files(id,Scope::Indices(vec![2]),Action::Exclude).await.unwrap();
    {let mut engine=engine.lock().unwrap();engine.complete=[50,0];engine.state="complete".into();}
    assert_eq!(service.reconcile_task(id).await.unwrap().status,TaskStatus::Completed);
    let reopened=service.control_bt_files(id,Scope::Indices(vec![2]),Action::Resume).await.unwrap();
    assert_eq!(reopened.id,id);
    assert_eq!(reopened.status,TaskStatus::Downloading);
    assert_eq!(engine.lock().unwrap().selection,[2].into());
    assert!(reopened.completed_at.is_none());
    assert_eq!(store.bt_file_intents(id).unwrap()[&2],Intent::Included);
    server.abort();
}

#[tokio::test]
async fn bt_file_control_completed_seeding_reopens_and_partial_failure_is_retryable() {
    let (store,id,service,engine,server)=setup(None).await;
    service.control_bt_files(id,Scope::Indices(vec![2]),Action::Exclude).await.unwrap();
    engine.lock().unwrap().complete=[50,0];
    let completed=service.reconcile_task(id).await.unwrap();
    assert_eq!(completed.status,TaskStatus::Completed);
    assert!(completed.p2p_sharing);
    engine.lock().unwrap().reject_resume=true;
    assert!(service.control_bt_files(id,Scope::Indices(vec![2]),Action::Resume).await.is_err());
    assert_eq!(store.find(id).unwrap().status,TaskStatus::Paused);
    assert!(store.find(id).unwrap().error.is_some());
    assert!(store.selection_confirmed(id).unwrap());
    assert_eq!(engine.lock().unwrap().gid,"new");
    assert_eq!(engine.lock().unwrap().selection,[2].into());
    engine.lock().unwrap().reject_resume=false;
    assert_eq!(service.control_bt_files(id,Scope::Indices(vec![2]),Action::Resume).await.unwrap().status,TaskStatus::Downloading);
    server.abort();
}

#[tokio::test]
async fn bt_file_control_late_metadata_preserves_pause_across_service_restart() {
    let (store,id,service,engine,server)=setup(None).await;
    service.control_bt_files(id,Scope::Indices(vec![2]),Action::Exclude).await.unwrap();
    {let mut engine=engine.lock().unwrap();engine.complete=[50,0];engine.state="complete".into();engine.pending_metadata=true;}
    // Keep the original completed record, then reopen into genuinely pending metadata.
    let mut completed=store.find(id).unwrap();completed.status=TaskStatus::Completed;
    store.apply_transfer_snapshot(completed).unwrap();
    let pending=service.control_bt_files(id,Scope::Indices(vec![2]),Action::Resume).await.unwrap();
    assert_eq!(pending.status,TaskStatus::AwaitingUser);
    assert_eq!(pending.status_message.as_deref(),Some("download.error.btResumePending"));
    service.control_bt_files(id,Scope::All,Action::Pause).await.unwrap();
    {let mut engine=engine.lock().unwrap();engine.pending_metadata=false;engine.state="paused".into();}
    let restarted=DownloadService::new(service.api(),store.clone());
    assert_eq!(restarted.reconcile_task(id).await.unwrap().status,TaskStatus::Paused);
    assert_eq!(engine.lock().unwrap().state,"paused");
    assert_eq!(restarted.control_bt_files(id,Scope::Indices(vec![2]),Action::Resume).await.unwrap().status,TaskStatus::Downloading);
    assert_eq!(engine.lock().unwrap().selection,[2].into());
    server.abort();
}

#[tokio::test]
async fn bt_file_control_missing_source_and_directory_keep_task_and_payload_metadata() {
    let (store,id,service,engine,server)=setup(None).await;
    service.control_bt_files(id,Scope::Indices(vec![2]),Action::Exclude).await.unwrap();
    {let mut engine=engine.lock().unwrap();engine.complete=[50,0];engine.state="complete".into();}
    service.reconcile_task(id).await.unwrap();
    // A separate torrent fixture has no source file, but retains a verified output context.
    let torrent=store.create(NewTask { source:"/missing/original.torrent".into(),name:"bundle".into(),kind:"torrent".into(),is_private:false }).unwrap();
    store.bind_gid(torrent.id,"old-torrent").unwrap();
    store.upsert_files(torrent.id,&[(1,"/original-download/bundle/1.bin".into(),50,50,true),(2,"/original-download/bundle/2.bin".into(),50,0,false)]).unwrap();
    store.confirm_selection(torrent.id).unwrap();
    // Reconcile records the engine-authoritative dir; use its expected GID.
    engine.lock().unwrap().gid="old-torrent".into();
    service.reconcile_task(torrent.id).await.unwrap();
    let error=service.control_bt_files(torrent.id,Scope::Indices(vec![2]),Action::Resume).await.unwrap_err();
    assert!(error.to_string().contains("btSourceUnavailable"));
    assert_eq!(store.files(torrent.id).unwrap().len(),2);
    assert_eq!(store.find(torrent.id).unwrap().aria_gid.as_deref(),Some("old-torrent"));
    let no_directory=store.create(NewTask { source:MAGNET.replace("01234567","11234567"),name:"missing-dir".into(),kind:"magnet".into(),is_private:false }).unwrap();
    store.upsert_files(no_directory.id,&[(1,"/unknown/1.bin".into(),50,0,true)]).unwrap();
    store.confirm_selection(no_directory.id).unwrap();
    let mut task=store.find(no_directory.id).unwrap();task.status=TaskStatus::Paused;store.apply_transfer_snapshot(task).unwrap();
    let error=service.control_bt_files(no_directory.id,Scope::Indices(vec![1]),Action::Resume).await.unwrap_err();
    assert!(error.to_string().contains("btDirectoryUnavailable"));
    assert_eq!(store.files(no_directory.id).unwrap().len(),1);
    server.abort();
}

#[tokio::test]
async fn bt_file_control_torrent_reopens_original_source_and_rejects_changed_manifest() {
    for changed in [false,true] {
        let directory=tempfile::tempdir().unwrap(); let source=directory.path().join("original.torrent");
        std::fs::write(&source,b"mock torrent bytes").unwrap();
        let (store,_,service,engine,server)=setup(None).await;
        let torrent=store.create(NewTask { source:source.to_string_lossy().into_owned(), name:"bundle".into(),kind:"torrent".into(),is_private:false }).unwrap();
        store.bind_gid(torrent.id,"torrent-old").unwrap();
        store.upsert_files(torrent.id,&[(1,"/original-download/bundle/1.bin".into(),50,50,true),
            (2,"/original-download/bundle/2.bin".into(),50,0,false)]).unwrap();
        store.confirm_selection(torrent.id).unwrap();
        {let mut engine=engine.lock().unwrap();engine.gid="torrent-old".into();engine.complete=[50,0];engine.selection=[1].into();engine.state="complete".into();engine.changed_manifest=changed;}
        service.reconcile_task(torrent.id).await.unwrap();
        let result=service.control_bt_files(torrent.id,Scope::Indices(vec![2]),Action::Resume).await;
        if changed {
            assert!(result.unwrap_err().to_string().contains("btFilesChanged"));
            assert_eq!(store.find(torrent.id).unwrap().status,TaskStatus::Paused);
            assert_eq!(store.find(torrent.id).unwrap().aria_gid,None);
            assert_eq!(store.files(torrent.id).unwrap()[1].length,50);
            assert_eq!(store.files(torrent.id).unwrap()[1].path,"/original-download/bundle/2.bin");
            assert_eq!(store.bt_file_intents(torrent.id).unwrap()[&2],Intent::Excluded);
            assert!(store.was_engine_gid_deleted("new").unwrap());
            let queue=serde_json::to_value(versadown_lib::list_queue_tasks_for_scope(&store,None).unwrap()).unwrap();
            let task=queue.as_array().unwrap().iter().find(|task| task["id"]==torrent.id.to_string()).unwrap();
            assert_eq!(task["files"][1]["resource_relative_path"],"bundle/2.bin");
            assert!(!engine.lock().unwrap().calls.iter().any(|call| call["method"]=="aria2.unpause"));
        } else {
            let task=result.unwrap();assert_eq!(task.id,torrent.id);assert_eq!(task.status,TaskStatus::Downloading);
            assert_eq!(engine.lock().unwrap().selection,[2].into());
            assert_eq!(store.files(torrent.id).unwrap()[0].completed_length,50);
        }
        server.abort();
    }
}

#[tokio::test]
async fn bt_file_control_explicit_root_retry_reopens_failed_and_cancelled_without_restoring_excluded() {
    for status in [TaskStatus::Failed,TaskStatus::Cancelled] {
        let (store,id,service,engine,server)=setup(None).await;
        service.control_bt_files(id,Scope::Indices(vec![2]),Action::Exclude).await.unwrap();
        let mut task=store.find(id).unwrap();task.status=status;store.apply_transfer_snapshot(task).unwrap();
        engine.lock().unwrap().state=if status==TaskStatus::Failed { "error" } else { "removed" }.into();
        if status==TaskStatus::Cancelled {
            assert!(service.control_bt_files(id,Scope::Indices(vec![1]),Action::Resume).await.is_err());
        }
        let restarted=service.retry_bt_task(id).await.unwrap();
        assert_eq!(restarted.status,TaskStatus::Downloading);
        assert_eq!(restarted.id,id);
        assert_eq!(engine.lock().unwrap().selection,[1].into());
        assert_eq!(store.bt_file_intents(id).unwrap()[&2],Intent::Excluded);
        store.remove_task_record(id).unwrap();
        assert!(service.retry_bt_task(id).await.is_err());
        assert!(store.bt_file_intents(id).unwrap().is_empty());
        server.abort();
    }
}

#[tokio::test]
async fn bt_file_control_confirmation_retry_replaces_acknowledged_selection_intent() {
    let (store,id,service,engine,server)=setup(None).await;
    service.select_files(id,vec![1]).await.unwrap();
    assert_eq!(store.bt_file_intents(id).unwrap()[&2],Intent::Excluded);
    service.select_files(id,vec![2]).await.unwrap();
    assert_eq!(store.bt_file_intents(id).unwrap(),[(1,Intent::Excluded),(2,Intent::Included)].into());
    assert_eq!(engine.lock().unwrap().selection,[2].into());
    server.abort();
}

#[tokio::test]
async fn bt_file_control_rejections_do_not_fake_success_and_intent_survives_restart() {
    let directory=tempfile::tempdir().unwrap(); let path=directory.path().join("tasks.db");
    let (store,id,service,engine,server)=setup(Some(&path)).await;
    engine.lock().unwrap().reject_selection=true;
    assert!(service.control_bt_files(id,Scope::Indices(vec![1]),Action::Pause).await.is_err());
    assert!(store.bt_file_intents(id).unwrap().is_empty());
    engine.lock().unwrap().reject_selection=false;
    service.control_bt_files(id,Scope::All,Action::Pause).await.unwrap();
    engine.lock().unwrap().reject_resume=true;
    assert!(service.control_bt_files(id,Scope::Indices(vec![2]),Action::Resume).await.is_err());
    assert_eq!(store.find(id).unwrap().status,TaskStatus::Paused);
    assert_eq!(engine.lock().unwrap().selection,[2].into());
    let restored=TaskStore::open_path(&path).unwrap();
    assert_eq!(restored.bt_file_intents(id).unwrap(),[(1,Intent::Paused),(2,Intent::Included)].into());
    server.abort();
}
