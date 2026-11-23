package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/subtle"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"time"
)

type exportedEvent struct {
	event
	NoticeVersion int `json:"notice_version"`
}

func exportInstallation(ctx context.Context, dbPath string, input io.Reader, out io.Writer) error {
	const maxProofBytes = 2048
	body, err := io.ReadAll(io.LimitReader(input, maxProofBytes+1))
	if err != nil {
		return errors.New("could not read installation verification from stdin")
	}
	var id identity
	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.DisallowUnknownFields()
	if len(body) > maxProofBytes || decoder.Decode(&id) != nil || !id.valid() {
		return errors.New("expected installation verification JSON from stdin")
	}
	var extra json.RawMessage
	if decoder.Decode(&extra) != io.EOF {
		return errors.New("expected one installation verification object")
	}

	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	db, err := openDatabase(ctx, dbPath, true)
	if err != nil {
		return fmt.Errorf("open installation export database: %w", err)
	}
	defer db.Close()
	tx, err := db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var proof []byte
	var deleted sql.NullString
	err = tx.QueryRowContext(ctx, `SELECT deletion_hash, deleted_day FROM installations WHERE id = ?`,
		id.InstallationID).Scan(&proof, &deleted)
	digest := sha256.Sum256([]byte(id.DeletionToken))
	verificationFailed := errors.New("no retained installation or verification failed")
	if errors.Is(err, sql.ErrNoRows) {
		return verificationFailed
	}
	if err != nil {
		return err
	}
	if subtle.ConstantTimeCompare(digest[:], proof) != 1 {
		return verificationFailed
	}

	rows, err := tx.QueryContext(ctx, `
SELECT id, day, app_version, os, kind, profile, task_id, category, notice_version
FROM events WHERE installation_id = ? ORDER BY day, id`, id.InstallationID)
	if err != nil {
		return err
	}
	defer rows.Close()
	if _, err := fmt.Fprintf(out,
		`{"schema_version":1,"installation_id":%q,"withdrawn":%t,"events":[`,
		id.InstallationID, deleted.Valid); err != nil {
		return err
	}
	encoder := json.NewEncoder(out)
	separator := ""
	for rows.Next() {
		var entry exportedEvent
		err := rows.Scan(&entry.ID, &entry.Day, &entry.AppVersion, &entry.OS, &entry.Kind,
			&entry.Profile, &entry.TaskID, &entry.Category, &entry.NoticeVersion)
		if err != nil {
			return err
		}
		if _, err := io.WriteString(out, separator); err != nil {
			return err
		}
		if err := encoder.Encode(entry); err != nil {
			return err
		}
		separator = ","
	}
	if err := rows.Err(); err != nil {
		return err
	}
	_, err = io.WriteString(out, "]}\n")
	return err
}
