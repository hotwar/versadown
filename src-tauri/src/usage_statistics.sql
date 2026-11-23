PRAGMA secure_delete = ON;

CREATE TABLE IF NOT EXISTS usage_has_opted_in (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1)
);
CREATE TABLE IF NOT EXISTS usage_consent (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    notice_version INTEGER NOT NULL,
    installation_id TEXT NOT NULL,
    deletion_token TEXT NOT NULL,
    attempted INTEGER NOT NULL,
    consent_day TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS usage_deletion (
    singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
    installation_id TEXT NOT NULL,
    deletion_token TEXT NOT NULL,
    withdrawal_day TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS usage_events (
    id TEXT UNIQUE NOT NULL,
    day TEXT NOT NULL,
    local_task_id TEXT,
    payload TEXT NOT NULL,
    is_first_run INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS usage_tasks (
    local_id TEXT UNIQUE NOT NULL,
    task_id TEXT NOT NULL,
    day TEXT NOT NULL,
    submitted INTEGER NOT NULL DEFAULT 0,
    succeeded INTEGER NOT NULL DEFAULT 0
);
