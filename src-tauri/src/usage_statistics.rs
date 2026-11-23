use std::{
    fs::OpenOptions,
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::Duration,
};

use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use time::{Date, OffsetDateTime};
use tokio::sync::{watch, Notify};
use uuid::Uuid;

use crate::{DownloadTask, TaskStatus, TaskStore};

const SCHEMA_VERSION: u32 = 1;
const NOTICE_VERSION: u32 = 1;
const EVENTS_URL: &str = "https://www.versadown.com/api/v1/usage/events";
const DELETE_URL: &str = "https://www.versadown.com/api/v1/usage/delete";
const MAX_AGE_DAYS: i64 = 30;
const RECEIPT_DAYS: i64 = 92;
const MAX_EVENTS: i64 = 1_000;
const MAX_TRACKED_TASKS: i64 = 4_096;
const BATCH_SIZE: i64 = 50;
const DATABASE_NAME: &str = "usage-statistics.sqlite";
pub(crate) const SETTINGS_ERROR: &str = "usage_statistics_unavailable";
const NOTICE_ERROR: &str = "usage_statistics_notice_changed";

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Profile {
    NewProfile,
    ExistingProfile,
    Unknown,
}

pub(crate) fn allowed(test_profile: bool, official_profile: bool) -> bool {
    !test_profile
        && official_profile
        && !cfg!(any(test, feature = "native-smoke", debug_assertions))
        && option_env!("VD_USAGE_TELEMETRY") == Some("1")
}

pub(crate) fn profile_before_startup(data_dir: &Path, allowed: bool) -> Profile {
    if !allowed {
        return Profile::Unknown;
    }
    match (
        data_dir.join("settings.json").try_exists(),
        data_dir.join("tasks.sqlite").try_exists(),
    ) {
        (Ok(true), _) | (_, Ok(true)) => Profile::ExistingProfile,
        (Ok(false), Ok(false)) => Profile::NewProfile,
        _ => Profile::Unknown,
    }
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum Category {
    Direct,
    Cloud,
    WebVideo,
    Torrent,
    Magnet,
    Ed2k,
    Other,
}

impl Category {
    fn of(task: &DownloadTask) -> Self {
        match task.kind.as_str() {
            "web_video" | "hls" | "dash" => Self::WebVideo,
            "torrent" => Self::Torrent,
            "magnet" => Self::Magnet,
            "ed2k" => Self::Ed2k,
            "cloud" => Self::Cloud,
            "file" | "ftp" => Self::Direct,
            _ => Self::Other,
        }
    }
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum EventKind {
    FirstRun { profile: Profile },
    AppStart,
    TaskCreated { task_id: Uuid, category: Category },
    TaskSucceeded { task_id: Uuid, category: Category },
    TaskFailed { task_id: Uuid, category: Category },
    TaskCancelled { task_id: Uuid, category: Category },
}

#[derive(Deserialize, Serialize)]
struct Event {
    id: Uuid,
    day: String,
    app_version: String,
    os: String,
    #[serde(flatten)]
    kind: EventKind,
}

#[derive(Clone, PartialEq, Serialize)]
struct Proof {
    installation_id: String,
    deletion_token: String,
}

#[derive(Serialize)]
struct EventBatch {
    schema_version: u32,
    notice_version: u32,
    #[serde(flatten)]
    proof: Proof,
    events: Vec<Event>,
}

#[derive(Serialize)]
struct Deletion {
    schema_version: u32,
    #[serde(flatten)]
    proof: Proof,
}

enum Work {
    Post(EventBatch),
    Delete(Deletion),
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UsageSettings {
    available: bool,
    enabled: bool,
    deletion_pending: bool,
    notice_version: u32,
    installation_id: Option<String>,
}

impl UsageSettings {
    fn unavailable() -> Self {
        Self {
            available: false,
            enabled: false,
            deletion_pending: false,
            notice_version: NOTICE_VERSION,
            installation_id: None,
        }
    }
}

#[derive(Default)]
pub(crate) struct UsageState(Option<Arc<UsageStatistics>>);

pub(crate) struct UsageStatistics {
    db: Mutex<Connection>,
    profile: Profile,
    enabled: AtomicBool,
    wake: Notify,
    invalidation: watch::Sender<()>,
}

impl UsageState {
    pub(crate) fn setup(
        data_dir: &Path,
        allowed: bool,
        profile: Profile,
        store: &TaskStore,
    ) -> Self {
        if !allowed {
            return Self::default();
        }
        let setup = || -> Result<_, Box<dyn std::error::Error>> {
            let path = data_dir.join(DATABASE_NAME);
            let mut options = OpenOptions::new();
            options.append(true).create(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                options.mode(0o600);
            }
            options.open(&path)?;
            let statistics = Arc::new(UsageStatistics::open(Connection::open(path)?, profile)?);
            statistics.exclude_tasks(store.private_usage_task_ids()?);
            let client = reqwest::Client::builder()
                .https_only(true)
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(Duration::from_secs(5))
                .timeout(Duration::from_secs(12))
                .build()?;
            tauri::async_runtime::spawn(Arc::clone(&statistics).run(client));
            Ok(statistics)
        };
        Self(setup().ok())
    }

    pub(crate) fn statistics(&self) -> Option<Arc<UsageStatistics>> {
        self.0.clone()
    }
}

impl UsageStatistics {
    fn open(mut db: Connection, profile: Profile) -> rusqlite::Result<Self> {
        db.busy_timeout(Duration::ZERO)?;
        db.execute_batch(include_str!("usage_statistics.sql"))?;
        let tx = db.transaction()?;
        let today = today();
        if active(&tx)?.is_some_and(|(notice, _, _)| notice != NOTICE_VERSION) {
            withdraw(&tx, today)?;
        }
        prune(&tx, today)?;
        let enabled = active(&tx)?.is_some();
        if enabled {
            queue(&tx, today, EventKind::AppStart, None)?;
        }
        tx.commit()?;
        Ok(Self {
            db: Mutex::new(db),
            profile,
            enabled: AtomicBool::new(enabled),
            wake: Notify::new(),
            invalidation: watch::channel(()).0,
        })
    }

    pub(crate) fn change(
        &self,
        enabled: bool,
        notice_version: u32,
    ) -> Result<UsageSettings, &'static str> {
        // A stale settings page may always withdraw, including after a notice change.
        if enabled && notice_version != NOTICE_VERSION {
            return Err(NOTICE_ERROR);
        }
        let mut db = self.db.lock().map_err(|_| SETTINGS_ERROR)?;
        if !enabled {
            self.enabled.store(false, Ordering::Release);
            self.invalidation.send_replace(());
        }
        let result = (|| -> rusqlite::Result<UsageSettings> {
            let tx = db.transaction()?;
            let today = today();
            if !enabled || !self.enabled.load(Ordering::Acquire) {
                withdraw(&tx, today)?;
            }
            let enabled = enabled && !deletion_pending(&tx)?;
            if enabled && active(&tx)?.is_none() {
                let returning: bool = tx.query_row(
                    "SELECT EXISTS(SELECT 1 FROM usage_has_opted_in)",
                    [],
                    |row| row.get(0),
                )?;
                tx.execute("INSERT OR IGNORE INTO usage_has_opted_in VALUES (1)", [])?;
                tx.execute(
                    "INSERT INTO usage_consent VALUES (1, ?1, ?2, ?3, 0, ?4)",
                    params![
                        NOTICE_VERSION,
                        Uuid::new_v4().to_string(),
                        Uuid::new_v4().to_string(),
                        today.to_string()
                    ],
                )?;
                let profile = if returning {
                    Profile::ExistingProfile
                } else {
                    self.profile
                };
                queue(&tx, today, EventKind::FirstRun { profile }, None)?;
                queue(&tx, today, EventKind::AppStart, None)?;
            }
            let result = settings(&tx, enabled)?;
            tx.commit()?;
            self.enabled.store(enabled, Ordering::Release);
            Ok(result)
        })();
        self.wake.notify_one();
        result.map_err(|_| SETTINGS_ERROR)
    }

    pub(crate) fn track_task(&self, task: &DownloadTask) {
        if task.is_private || !self.enabled.load(Ordering::Acquire) {
            return;
        }
        let Ok(db) = self.db.lock() else { return };
        if !self.enabled.load(Ordering::Acquire) {
            return;
        }
        // Never store a URL, path, error, provider, name or native ID in the wire payload.
        let _ = db.execute(
            "INSERT OR IGNORE INTO usage_tasks (local_id, task_id, day) VALUES (?1, ?2, ?3)",
            params![
                task.id.to_string(),
                Uuid::new_v4().to_string(),
                today().to_string()
            ],
        );
        let _ = db.execute(
            "DELETE FROM usage_tasks WHERE rowid < (SELECT rowid FROM usage_tasks ORDER BY rowid DESC LIMIT 1 OFFSET ?1)",
            [MAX_TRACKED_TASKS - 1],
        );
    }

    pub(crate) fn is_enabled(&self) -> bool {
        self.enabled.load(Ordering::Acquire)
    }

    pub(crate) fn task_transition(
        &self,
        task: &DownloadTask,
        previous: TaskStatus,
        confirmed: bool,
    ) {
        if task.is_private || task.status == previous || !self.enabled.load(Ordering::Acquire) {
            return;
        }
        if !matches!(
            task.status,
            TaskStatus::Queued
                | TaskStatus::Downloading
                | TaskStatus::Processing
                | TaskStatus::Completed
                | TaskStatus::Failed
                | TaskStatus::Cancelled
        ) {
            return;
        }
        let Ok(mut db) = self.db.lock() else { return };
        if !self.enabled.load(Ordering::Acquire) {
            return;
        }
        let _ = record_task_transition(&mut db, task, previous, confirmed);
    }

    pub(crate) fn exclude_tasks(&self, ids: impl IntoIterator<Item = Uuid>) {
        if !self.enabled.load(Ordering::Acquire) {
            return;
        }
        let Ok(mut db) = self.db.lock() else { return };
        let result = (|| -> rusqlite::Result<bool> {
            let tx = db.transaction()?;
            let mut excluded = false;
            for id in ids {
                let id = id.to_string();
                excluded |=
                    tx.execute("DELETE FROM usage_events WHERE local_task_id = ?1", [&id])? > 0;
                excluded |= tx.execute("DELETE FROM usage_tasks WHERE local_id = ?1", [&id])? > 0;
            }
            tx.commit()?;
            Ok(excluded)
        })();
        match result {
            Ok(false) => {}
            Ok(true) => {
                self.invalidation.send_replace(());
            }
            Err(_) => {
                // Fail closed if an unsent queue could still contain a newly private task.
                self.enabled.store(false, Ordering::Release);
                self.invalidation.send_replace(());
                let _ = db.transaction().and_then(|tx| {
                    withdraw(&tx, today())?;
                    tx.commit()
                });
            }
        }
    }

    async fn run(self: Arc<Self>, client: reqwest::Client) {
        let mut changes = self.invalidation.subscribe();
        let mut backoff = Duration::from_secs(5);
        loop {
            changes.borrow_and_update();
            let usage = self.clone();
            let work = tauri::async_runtime::spawn_blocking(move || usage.next_work())
                .await
                .ok()
                .and_then(Result::ok)
                .flatten();
            let delay = match work {
                Some(work) => {
                    let response = match &work {
                        Work::Post(body) => tokio::select! {
                            biased;
                            _ = changes.changed() => continue,
                            response = client.post(EVENTS_URL).json(body).send() => response,
                        },
                        Work::Delete(body) => client.post(DELETE_URL).json(body).send().await,
                    };
                    let status = response.ok().map(|response| response.status().as_u16());
                    let delivered = status == Some(204);
                    let discard_batch =
                        matches!((&work, status), (Work::Post(_), Some(400 | 413 | 422)));
                    let invalid_consent =
                        matches!((&work, status), (Work::Post(_), Some(403 | 410)));
                    if delivered || discard_batch || invalid_consent {
                        let usage = self.clone();
                        let acknowledged = tauri::async_runtime::spawn_blocking(move || {
                            usage.acknowledge(work, invalid_consent)
                        })
                        .await
                        .is_ok_and(|result| result.is_ok());
                        if acknowledged {
                            backoff = Duration::from_secs(5);
                            tokio::time::sleep(Duration::from_secs(1)).await;
                            continue;
                        }
                    }
                    let delay = backoff;
                    backoff = (backoff * 2).min(Duration::from_secs(15 * 60));
                    delay
                }
                None => Duration::from_secs(20),
            };
            tokio::select! {
                _ = tokio::time::sleep(delay) => {},
                _ = self.wake.notified() => { backoff = Duration::from_secs(5); },
            }
        }
    }

    fn next_work(&self) -> rusqlite::Result<Option<Work>> {
        let mut db = self.db.lock().map_err(|_| rusqlite::Error::InvalidQuery)?;
        let tx = db.transaction()?;
        prune(&tx, today())?;
        // Prioritize withdrawal before any upload. This also bounds outstanding
        // receipts when the user switches the optional setting multiple times.
        let deletion = tx
            .query_row(
                "SELECT installation_id, deletion_token FROM usage_deletion",
                [],
                read_proof,
            )
            .optional()?;
        let work = if let Some(proof) = deletion {
            Some(Work::Delete(Deletion {
                schema_version: SCHEMA_VERSION,
                proof,
            }))
        } else if let Some((notice_version, proof, _)) =
            active(&tx)?.filter(|_| self.enabled.load(Ordering::Acquire))
        {
            let events = {
                let mut statement =
                    tx.prepare("SELECT payload FROM usage_events ORDER BY rowid LIMIT ?1")?;
                let rows = statement.query_map([BATCH_SIZE], |row| row.get::<_, String>(0))?;
                rows.collect::<rusqlite::Result<Vec<_>>>()?
                    .into_iter()
                    .map(|json| {
                        serde_json::from_str(&json).map_err(|error| {
                            rusqlite::Error::FromSqlConversionFailure(
                                0,
                                rusqlite::types::Type::Text,
                                Box::new(error),
                            )
                        })
                    })
                    .collect::<rusqlite::Result<Vec<Event>>>()?
            };
            if events.is_empty() {
                None
            } else {
                tx.execute(
                    "UPDATE usage_consent SET attempted = 1 WHERE attempted = 0",
                    [],
                )?;
                Some(Work::Post(EventBatch {
                    schema_version: SCHEMA_VERSION,
                    notice_version,
                    proof,
                    events,
                }))
            }
        } else {
            None
        };
        tx.commit()?;
        Ok(work)
    }

    fn acknowledge(&self, work: Work, invalid_consent: bool) -> rusqlite::Result<()> {
        let mut db = self.db.lock().map_err(|_| rusqlite::Error::InvalidQuery)?;
        let tx = db.transaction()?;
        match work {
            Work::Delete(deletion) => {
                tx.execute(
                    "DELETE FROM usage_deletion WHERE installation_id = ?1",
                    [deletion.proof.installation_id],
                )?;
            }
            Work::Post(batch) => {
                if active(&tx)?.is_some_and(|(_, proof, _)| proof == batch.proof) {
                    if invalid_consent {
                        // The receiver has already revoked this ID or cannot verify its proof.
                        self.enabled.store(false, Ordering::Release);
                        clear_consent(&tx)?;
                    } else {
                        for event in batch.events {
                            tx.execute(
                                "DELETE FROM usage_events WHERE id = ?1",
                                [event.id.to_string()],
                            )?;
                        }
                    }
                }
            }
        }
        tx.commit()
    }
}

fn today() -> Date {
    OffsetDateTime::now_utc().date()
}

fn read_proof(row: &rusqlite::Row<'_>) -> rusqlite::Result<Proof> {
    Ok(Proof {
        installation_id: row.get("installation_id")?,
        deletion_token: row.get("deletion_token")?,
    })
}

fn active(db: &Connection) -> rusqlite::Result<Option<(u32, Proof, bool)>> {
    db.query_row(
        "SELECT notice_version, installation_id, deletion_token, attempted FROM usage_consent",
        [],
        |row| Ok((row.get(0)?, read_proof(row)?, row.get(3)?)),
    )
    .optional()
}

fn settings(db: &Connection, enabled: bool) -> rusqlite::Result<UsageSettings> {
    let installation_id = active(db)?
        .filter(|_| enabled)
        .map(|(_, proof, _)| proof.installation_id);
    Ok(UsageSettings {
        available: true,
        enabled: installation_id.is_some(),
        deletion_pending: deletion_pending(db)?,
        notice_version: NOTICE_VERSION,
        installation_id,
    })
}

fn deletion_pending(db: &Connection) -> rusqlite::Result<bool> {
    db.query_row("SELECT EXISTS(SELECT 1 FROM usage_deletion)", [], |row| {
        row.get(0)
    })
}

fn clear_consent(db: &Connection) -> rusqlite::Result<()> {
    db.execute_batch(
        "DELETE FROM usage_events; DELETE FROM usage_tasks; DELETE FROM usage_consent;",
    )
}

fn withdraw(db: &Connection, day: Date) -> rusqlite::Result<()> {
    if let Some((_, proof, true)) = active(db)? {
        db.execute(
            "INSERT INTO usage_deletion VALUES (1, ?1, ?2, ?3)",
            params![proof.installation_id, proof.deletion_token, day.to_string()],
        )?;
    }
    clear_consent(db)
}

fn prune(db: &Connection, day: Date) -> rusqlite::Result<()> {
    let stale = day
        .saturating_sub(time::Duration::days(MAX_AGE_DAYS))
        .to_string();
    db.execute("DELETE FROM usage_events WHERE day < ?1", [&stale])?;
    db.execute("DELETE FROM usage_tasks WHERE day < ?1", [&stale])?;
    let settled = day
        .saturating_sub(time::Duration::days(RECEIPT_DAYS))
        .to_string();
    db.execute(
        "DELETE FROM usage_deletion WHERE withdrawal_day < ?1",
        [settled],
    )?;
    Ok(())
}

fn queue(db: &Connection, day: Date, kind: EventKind, task: Option<Uuid>) -> rusqlite::Result<()> {
    let event = Event {
        id: Uuid::new_v4(),
        day: day.to_string(),
        app_version: env!("CARGO_PKG_VERSION").to_string(),
        os: std::env::consts::OS.to_string(),
        kind,
    };
    let payload = serde_json::to_string(&event)
        .map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))?;
    if db.query_row("SELECT count(*) FROM usage_events", [], |row| {
        row.get::<_, i64>(0)
    })? >= MAX_EVENTS
    {
        db.execute("DELETE FROM usage_events WHERE rowid = (SELECT min(rowid) FROM usage_events WHERE is_first_run = 0)", [])?;
    }
    db.execute(
        "INSERT INTO usage_events (id, day, local_task_id, payload, is_first_run) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![event.id.to_string(), event.day, task.map(|id| id.to_string()), payload, matches!(kind, EventKind::FirstRun { .. })],
    )?;
    Ok(())
}

fn record_task_transition(
    db: &mut Connection,
    task: &DownloadTask,
    previous: TaskStatus,
    confirmed: bool,
) -> rusqlite::Result<()> {
    let tx = db.transaction()?;
    let local_id = task.id.to_string();
    let tracked = tx
        .query_row(
            "SELECT task_id, submitted, succeeded FROM usage_tasks WHERE local_id = ?1",
            [&local_id],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, bool>(1)?,
                    row.get::<_, bool>(2)?,
                ))
            },
        )
        .optional()?;
    let Some((task_id, mut submitted, succeeded)) = tracked else {
        return Ok(());
    };
    if succeeded {
        return Ok(());
    }
    let task_id = Uuid::parse_str(&task_id).map_err(|_| rusqlite::Error::InvalidQuery)?;
    let category = Category::of(task);
    let day = today();
    if !submitted
        && confirmed
        && matches!(
            task.status,
            TaskStatus::Queued
                | TaskStatus::Downloading
                | TaskStatus::Processing
                | TaskStatus::Completed
        )
    {
        queue(
            &tx,
            day,
            EventKind::TaskCreated { task_id, category },
            Some(task.id),
        )?;
        tx.execute(
            "UPDATE usage_tasks SET submitted = 1 WHERE local_id = ?1",
            [&local_id],
        )?;
        submitted = true;
    }
    let kind = match task.status {
        TaskStatus::Completed if submitted => Some(EventKind::TaskSucceeded { task_id, category }),
        TaskStatus::Failed if submitted && previous != TaskStatus::Cancelled => {
            Some(EventKind::TaskFailed { task_id, category })
        }
        TaskStatus::Cancelled if submitted && previous != TaskStatus::Failed => {
            Some(EventKind::TaskCancelled { task_id, category })
        }
        _ => None,
    };
    if let Some(kind) = kind {
        queue(&tx, day, kind, Some(task.id))?;
        tx.execute(
            "UPDATE usage_tasks SET succeeded = ?1 WHERE local_id = ?2",
            params![task.status == TaskStatus::Completed, local_id],
        )?;
    }
    tx.commit()
}

#[tauri::command]
pub(crate) async fn get_usage_statistics_settings(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, UsageState>,
) -> Result<UsageSettings, &'static str> {
    if window.label() != "main" {
        return Err(SETTINGS_ERROR);
    }
    let Some(usage) = state.statistics() else {
        return Ok(UsageSettings::unavailable());
    };
    tauri::async_runtime::spawn_blocking(move || {
        let db = usage.db.lock().map_err(|_| SETTINGS_ERROR)?;
        settings(&db, usage.enabled.load(Ordering::Acquire)).map_err(|_| SETTINGS_ERROR)
    })
    .await
    .map_err(|_| SETTINGS_ERROR)?
}

#[tauri::command]
pub(crate) async fn set_usage_statistics_enabled(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, crate::commands::AppState>,
    enabled: bool,
    notice_version: u32,
) -> Result<UsageSettings, &'static str> {
    if window.label() != "main" {
        return Err(SETTINGS_ERROR);
    }
    let store = state.store.clone();
    tauri::async_runtime::spawn_blocking(move || {
        store.change_usage_settings(enabled, notice_version)
    })
    .await
    .map_err(|_| SETTINGS_ERROR)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::NewTask;

    fn open(path: &Path, profile: Profile) -> Arc<UsageStatistics> {
        Arc::new(UsageStatistics::open(Connection::open(path).unwrap(), profile).unwrap())
    }

    fn events(usage: &UsageStatistics) -> EventBatch {
        let Some(Work::Post(events)) = usage.next_work().unwrap() else {
            panic!("expected an event batch");
        };
        events
    }

    #[test]
    fn consent_is_optional_with_durable_ids_and_independent_withdrawal_proof() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(DATABASE_NAME);
        let usage = open(&path, Profile::NewProfile);
        assert!(usage.next_work().unwrap().is_none());
        assert!(usage.change(true, NOTICE_VERSION + 1).is_err());
        assert!(usage.next_work().unwrap().is_none());
        let enabled = usage.change(true, NOTICE_VERSION).unwrap();
        let batch = events(&usage);
        assert_eq!(
            enabled.installation_id.as_deref(),
            Some(batch.proof.installation_id.as_str())
        );
        assert_ne!(batch.proof.installation_id, batch.proof.deletion_token);
        assert!(matches!(
            batch.events[0].kind,
            EventKind::FirstRun {
                profile: Profile::NewProfile
            }
        ));
        let prior_ids: Vec<_> = batch.events.iter().map(|event| event.id).collect();
        drop(usage);

        let usage = open(&path, Profile::ExistingProfile);
        let retry = events(&usage);
        assert_eq!(
            retry
                .events
                .iter()
                .take(2)
                .map(|event| event.id)
                .collect::<Vec<_>>(),
            prior_ids
        );
        assert!(retry.proof == batch.proof);
        let withdrawn = usage.change(false, 0).unwrap();
        assert!(withdrawn.deletion_pending);
        assert!(!withdrawn.enabled);
        assert!(withdrawn.installation_id.is_none());
        drop(usage);

        let usage = open(&path, Profile::ExistingProfile);
        let pending = usage.change(true, NOTICE_VERSION).unwrap();
        assert!(!pending.enabled);
        assert!(pending.deletion_pending);
        let Some(Work::Delete(deletion)) = usage.next_work().unwrap() else {
            panic!("deletion must complete before renewed consent");
        };
        assert!(deletion.proof == batch.proof);
        usage.acknowledge(Work::Delete(deletion), false).unwrap();
        let renewed_settings = usage.change(true, NOTICE_VERSION).unwrap();
        assert!(renewed_settings.enabled);
        assert_ne!(renewed_settings.installation_id, enabled.installation_id);
        usage.acknowledge(Work::Post(retry), false).unwrap();
        let renewed = events(&usage);
        assert_eq!(renewed.events.len(), 2);
        assert!(matches!(
            renewed.events[0].kind,
            EventKind::FirstRun {
                profile: Profile::ExistingProfile
            }
        ));
    }

    #[test]
    fn stale_notice_retires_previously_uploaded_identity_and_clears_old_events() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join(DATABASE_NAME);
        let usage = open(&path, Profile::ExistingProfile);
        usage.change(true, NOTICE_VERSION).unwrap();
        let batch = events(&usage);
        usage
            .db
            .lock()
            .unwrap()
            .execute("UPDATE usage_consent SET notice_version = 0", [])
            .unwrap();
        drop(usage);
        let usage = open(&path, Profile::ExistingProfile);
        assert!(!usage.enabled.load(Ordering::Relaxed));
        let Some(Work::Delete(deletion)) = usage.next_work().unwrap() else {
            panic!("old identity must be retired");
        };
        assert!(deletion.proof == batch.proof);
        usage.acknowledge(Work::Delete(deletion), false).unwrap();
        assert!(usage.next_work().unwrap().is_none());
    }

    #[test]
    fn offline_withdrawal_drops_never_attempted_events_without_a_network_request() {
        let usage =
            UsageStatistics::open(Connection::open_in_memory().unwrap(), Profile::Unknown).unwrap();
        usage.change(true, NOTICE_VERSION).unwrap();
        let settings = usage.change(false, NOTICE_VERSION).unwrap();
        assert!(!settings.deletion_pending);
        assert!(usage.next_work().unwrap().is_none());
    }

    #[test]
    fn actual_store_transitions_report_only_submitted_ordinary_new_tasks() {
        let usage = Arc::new(
            UsageStatistics::open(Connection::open_in_memory().unwrap(), Profile::Unknown).unwrap(),
        );
        let tasks = TaskStore::open_in_memory().unwrap();
        tasks.bind_usage_statistics(usage.clone());
        let old = tasks
            .create(NewTask::direct("https://example.invalid/old"))
            .unwrap();
        tasks.change_usage_settings(true, NOTICE_VERSION).unwrap();
        let imported = tasks
            .import_engine_task(NewTask::direct("https://example.invalid/imported"))
            .unwrap();
        let preview = tasks
            .create(NewTask::direct("https://example.invalid/preview"))
            .unwrap();
        let moved_private = tasks
            .create(NewTask::direct("https://example.invalid/later-private"))
            .unwrap();
        let private = tasks
            .create(NewTask {
                is_private: true,
                ..NewTask::direct("https://example.invalid/private")
            })
            .unwrap();
        let ordinary = tasks
            .create(NewTask::direct("https://example.invalid/secret-url"))
            .unwrap();
        let mut unconfirmed = tasks
            .create(NewTask {
                kind: "torrent".into(),
                ..NewTask::direct("https://example.invalid/unconfirmed.torrent")
            })
            .unwrap();
        unconfirmed.status = TaskStatus::Completed;
        tasks.apply_transfer_snapshot(unconfirmed).unwrap();
        for task in [old, imported, private] {
            let mut task = tasks.transition(task.id, TaskStatus::Queued).unwrap();
            task.status = TaskStatus::Completed;
            tasks.apply_transfer_snapshot(task).unwrap();
        }
        tasks
            .transition(preview.id, TaskStatus::AwaitingUser)
            .unwrap();
        tasks.set_task_private(preview.id, true).unwrap();
        tasks.transition(preview.id, TaskStatus::Queued).unwrap();
        tasks
            .transition(moved_private.id, TaskStatus::Queued)
            .unwrap();
        tasks.set_task_private(moved_private.id, true).unwrap();
        tasks.set_task_private(moved_private.id, false).unwrap();
        let mut moved = tasks.find(moved_private.id).unwrap();
        moved.status = TaskStatus::Completed;
        tasks.apply_transfer_snapshot(moved).unwrap();

        tasks.transition(ordinary.id, TaskStatus::Queued).unwrap();
        tasks
            .fail(ordinary.id, "secret failure with local path")
            .unwrap();
        let mut retry = tasks.find(ordinary.id).unwrap();
        retry.status = TaskStatus::Downloading;
        let mut complete = tasks.apply_transfer_snapshot(retry).unwrap();
        complete.status = TaskStatus::Completed;
        tasks.apply_transfer_snapshot(complete.clone()).unwrap();
        tasks.apply_transfer_snapshot(complete).unwrap();
        let batch = events(&usage);
        let wire = serde_json::to_value(batch).unwrap();
        let events = wire["events"].as_array().unwrap();
        let kinds: Vec<_> = events
            .iter()
            .map(|event| event["kind"].as_str().unwrap())
            .collect();
        assert_eq!(
            kinds,
            [
                "first_run",
                "app_start",
                "task_created",
                "task_failed",
                "task_succeeded"
            ]
        );
        let id = events[2]["task_id"].as_str().unwrap();
        assert_ne!(id, ordinary.id.to_string());
        assert_eq!(events[3]["task_id"], id);
        assert_eq!(events[4]["task_id"], id);
        assert!(!wire.to_string().contains("secret"));
        assert_eq!(wire["schema_version"], 1);
        assert_eq!(wire["notice_version"], 1);
    }

    #[test]
    fn offline_storage_drops_stale_rows_and_stays_bounded() {
        let usage =
            UsageStatistics::open(Connection::open_in_memory().unwrap(), Profile::Unknown).unwrap();
        usage.change(true, NOTICE_VERSION).unwrap();
        let db = usage.db.lock().unwrap();
        let day = today();
        queue(
            &db,
            day.saturating_sub(time::Duration::days(31)),
            EventKind::AppStart,
            None,
        )
        .unwrap();
        prune(&db, day).unwrap();
        let count = || {
            db.query_row("SELECT count(*) FROM usage_events", [], |row| {
                row.get::<_, i64>(0)
            })
            .unwrap()
        };
        assert_eq!(count(), 2);
        for _ in 0..MAX_EVENTS {
            queue(&db, day, EventKind::AppStart, None).unwrap();
        }
        assert_eq!(count(), MAX_EVENTS);
        drop(db);
        let batch = events(&usage);
        assert_eq!(batch.events.len(), usize::try_from(BATCH_SIZE).unwrap());
        assert!(matches!(batch.events[0].kind, EventKind::FirstRun { .. }));
        assert!(serde_json::to_vec(&batch).unwrap().len() < 32_768);
    }
}
