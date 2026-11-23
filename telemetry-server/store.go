package main

import (
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"time"

	_ "github.com/mattn/go-sqlite3"
)

var (
	errInvalidProof = errors.New("invalid installation proof")
	errRevoked      = errors.New("installation statistics revoked")
)

const schema = `
CREATE TABLE IF NOT EXISTS installations (
    id TEXT PRIMARY KEY,
    deletion_hash BLOB NOT NULL,
    deleted_day TEXT
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS events (
    installation_id TEXT NOT NULL REFERENCES installations(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    notice_version INTEGER NOT NULL,
    day TEXT NOT NULL,
    app_version TEXT NOT NULL,
    os TEXT NOT NULL,
    kind TEXT NOT NULL,
    profile TEXT NOT NULL,
    task_id TEXT NOT NULL,
    category TEXT NOT NULL,
    PRIMARY KEY(installation_id, id)
) WITHOUT ROWID;

CREATE UNIQUE INDEX IF NOT EXISTS only_first_run
ON events(installation_id) WHERE kind = 'first_run';

CREATE UNIQUE INDEX IF NOT EXISTS only_task_creation
ON events(installation_id, task_id) WHERE kind = 'task_created';

CREATE INDEX IF NOT EXISTS events_by_day ON events(day);
CREATE INDEX IF NOT EXISTS event_by_installation_kind_day ON events(installation_id, kind, day);
`

func openDatabase(ctx context.Context, path string, readOnly bool) (*sql.DB, error) {
	path, err := filepath.Abs(path)
	if err != nil {
		return nil, err
	}
	params := url.Values{
		"_busy_timeout": []string{"2000"},
		"_foreign_keys": []string{"on"},
	}
	if readOnly {
		params.Set("mode", "ro")
		params.Set("_query_only", "on")
	} else {
		if err := checkPrivateDatabaseFile(path); err != nil {
			return nil, err
		}
		params.Set("mode", "rw")
		params.Set("_journal_mode", "WAL")
		params.Set("_synchronous", "FULL")
		params.Set("_secure_delete", "on")
	}
	dsn := url.URL{Scheme: "file", Path: filepath.ToSlash(path), RawQuery: params.Encode()}
	db, err := sql.Open("sqlite3", dsn.String())
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	if err := db.PingContext(ctx); err != nil {
		db.Close()
		return nil, err
	}
	if !readOnly {
		tx, err := db.BeginTx(ctx, nil)
		if err != nil {
			db.Close()
			return nil, err
		}
		if _, err = tx.ExecContext(ctx, schema); err != nil {
			tx.Rollback()
		} else {
			err = tx.Commit()
		}
		if err != nil {
			db.Close()
			return nil, err
		}
	}
	return db, nil
}

func checkPrivateDatabaseFile(path string) error {
	parent, err := os.Stat(filepath.Dir(path))
	if err != nil {
		return err
	}
	if !parent.IsDir() || parent.Mode().Perm()&0o077 != 0 {
		return errors.New("database directory must be private (0700)")
	}
	file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
	if err == nil {
		return file.Close()
	}
	if !errors.Is(err, os.ErrExist) {
		return err
	}
	info, err := os.Lstat(path)
	if err != nil {
		return err
	}
	if !info.Mode().IsRegular() || info.Mode().Perm()&0o077 != 0 {
		return errors.New("database must be a private regular file (0600)")
	}
	return nil
}

type store struct {
	db  *sql.DB
	now func() time.Time
}

func (s store) ingest(ctx context.Context, batch submission) error {
	oldest, newest := validDayRange(s.now())
	events := slices.DeleteFunc(batch.Events, func(event event) bool {
		return event.Day < oldest || event.Day > newest
	})
	if len(events) == 0 {
		return nil
	}
	digest := sha256.Sum256([]byte(batch.DeletionToken))

	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := bindInstallation(ctx, tx, batch.InstallationID, digest, false); err != nil {
		return err
	}
	stmt, err := tx.PrepareContext(ctx, `
INSERT INTO events(installation_id, id, notice_version, day, app_version, os, kind, profile, task_id, category)
VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`)
	if err != nil {
		return err
	}
	defer stmt.Close()
	for _, event := range events {
		if _, err := stmt.ExecContext(ctx, batch.InstallationID, event.ID, batch.NoticeVersion,
			event.Day, event.AppVersion, event.OS, event.Kind, event.Profile, event.TaskID, event.Category); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (s store) erase(ctx context.Context, id identity) error {
	digest := sha256.Sum256([]byte(id.DeletionToken))
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err := bindInstallation(ctx, tx, id.InstallationID, digest, true); err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `UPDATE installations SET deleted_day = ? WHERE id = ? AND deleted_day IS NULL`,
		s.now().UTC().Format(dateLayout), id.InstallationID)
	if err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM events WHERE installation_id = ?`, id.InstallationID); err != nil {
		return err
	}
	return tx.Commit()
}

func bindInstallation(ctx context.Context, tx *sql.Tx, id string, digest [32]byte, allowDeleted bool) error {
	_, err := tx.ExecContext(ctx, `INSERT INTO installations(id, deletion_hash) VALUES (?, ?) ON CONFLICT(id) DO NOTHING`, id, digest[:])
	if err != nil {
		return err
	}
	var stored []byte
	var deleted sql.NullString
	err = tx.QueryRowContext(ctx, `SELECT deletion_hash, deleted_day FROM installations WHERE id = ?`, id).Scan(&stored, &deleted)
	if err != nil {
		return err
	}
	if subtle.ConstantTimeCompare(digest[:], stored) != 1 {
		return errInvalidProof
	}
	if deleted.Valid && !allowDeleted {
		return errRevoked
	}
	return nil
}

func (s store) prune(ctx context.Context) error {
	today := s.now().UTC()
	earliestEvent := today.AddDate(0, 0, 1-retentionDays).Format(dateLayout)
	earliestTombstone := today.AddDate(0, 0, -tombstoneDays).Format(dateLayout)
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `DELETE FROM events WHERE day < ?`, earliestEvent); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `
DELETE FROM installations
WHERE deleted_day <= ?
OR (deleted_day IS NULL AND NOT EXISTS(SELECT 1 FROM events WHERE installation_id = installations.id))`, earliestTombstone); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	var busy, before, after int
	err = s.db.QueryRowContext(ctx, `PRAGMA wal_checkpoint(TRUNCATE)`).Scan(&busy, &before, &after)
	if err != nil {
		return fmt.Errorf("checkpoint: %w", err)
	}
	// An active read-only report can defer physical WAL cleanup. The next sweep retries.
	return nil
}
