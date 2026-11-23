package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func testID(index int) string {
	return fmt.Sprintf("00000000-0000-4000-8000-%012x", index)
}

func testStore(t *testing.T, now *time.Time) (store, string) {
	t.Helper()
	dir := t.TempDir()
	if err := os.Chmod(dir, 0o700); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "usage.db")
	db, err := openDatabase(context.Background(), path, false)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return store{db: db, now: func() time.Time { return *now }}, path
}

func testTime(t *testing.T, day string) time.Time {
	t.Helper()
	now, err := time.Parse(dateLayout, day)
	if err != nil {
		t.Fatal(err)
	}
	return now
}

func post(t *testing.T, srv service, path string, value any) *httptest.ResponseRecorder {
	t.Helper()
	payload, err := json.Marshal(value)
	if err != nil {
		t.Fatal(err)
	}
	return request(t, srv, path, payload, "application/json")
}

func request(t *testing.T, srv service, path string, payload []byte, contentType string) *httptest.ResponseRecorder {
	t.Helper()
	r := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(payload))
	r.Header.Set("Content-Type", contentType)
	w := httptest.NewRecorder()
	srv.ServeHTTP(w, r)
	return w
}

func assertStatus(t *testing.T, r *httptest.ResponseRecorder, want int) {
	t.Helper()
	if r.Code != want || r.Body.Len() != 0 {
		t.Fatalf("status %d body=%q, want %d empty", r.Code, r.Body.String(), want)
	}
}

func countRows(t *testing.T, s store, query string) int {
	t.Helper()
	var count int
	if err := s.db.QueryRow(query).Scan(&count); err != nil {
		t.Fatal(err)
	}
	return count
}

func TestIngestAndErase(t *testing.T) {
	now := testTime(t, "2026-10-15")
	s, _ := testStore(t, &now)
	srv := newService(s, false)
	id := identity{SchemaVersion: 1, InstallationID: testID(1), DeletionToken: testID(2)}
	created := event{ID: testID(10), Day: "2026-10-15", AppVersion: "0.3.2", OS: "windows",
		Kind: "task_created", TaskID: testID(100), Category: "direct"}
	createdAgain := created
	createdAgain.ID = testID(11)
	finished := created
	finished.ID, finished.Kind = testID(12), "task_failed"
	retried := finished
	retried.ID, retried.Kind = testID(13), "task_succeeded"
	batch := submission{identity: id, NoticeVersion: 1, Events: []event{created, createdAgain, finished, retried}}
	assertStatus(t, post(t, srv, eventsPath, batch), http.StatusNoContent)
	assertStatus(t, post(t, srv, eventsPath, batch), http.StatusNoContent)
	if got := countRows(t, s, "SELECT COUNT(*) FROM events"); got != 3 {
		t.Fatalf("got %d events, expected one creation and two outcomes", got)
	}

	var hash []byte
	if err := s.db.QueryRow("SELECT deletion_hash FROM installations").Scan(&hash); err != nil || len(hash) != 32 || string(hash) == id.DeletionToken {
		t.Fatal("expected installation proof to be stored only as SHA-256", err)
	}
	wrong := id
	wrong.DeletionToken = testID(3)
	assertStatus(t, post(t, srv, deletePath, wrong), http.StatusForbidden)
	assertStatus(t, post(t, srv, deletePath, id), http.StatusNoContent)
	assertStatus(t, post(t, srv, deletePath, id), http.StatusNoContent)
	assertStatus(t, post(t, srv, eventsPath, batch), http.StatusGone)
	if got := countRows(t, s, "SELECT COUNT(*) FROM events"); got != 0 {
		t.Fatalf("events after erasure = %d", got)
	}
	if got := countRows(t, s, "SELECT COUNT(*) FROM installations WHERE deleted_day IS NOT NULL"); got != 1 {
		t.Fatalf("withdrawal tombstones = %d", got)
	}

	srv.disableIngest = true
	assertStatus(t, post(t, srv, eventsPath, batch), http.StatusServiceUnavailable)
	assertStatus(t, post(t, srv, deletePath, id), http.StatusNoContent)

	srv.disableIngest = false
	id.InstallationID = testID(4)
	assertStatus(t, post(t, srv, deletePath, id), http.StatusNoContent)
	batch.identity = id
	assertStatus(t, post(t, srv, eventsPath, batch), http.StatusGone)
}

func TestIngressRejectsMalformedRequestsAtomically(t *testing.T) {
	now := testTime(t, "2026-10-15")
	s, _ := testStore(t, &now)
	srv := newService(s, false)
	valid := fmt.Sprintf(`{"schema_version":1,"notice_version":1,"installation_id":%q,"deletion_token":%q,"events":[{"id":%q,"day":"2026-10-15","app_version":"0.3.2","os":"windows","kind":"app_start"}]}`,
		testID(1), testID(2), testID(10))
	for name, payload := range map[string]string{
		"extra field":          strings.Replace(valid, `"windows"`, `"windows","url":"https://private.example"`, 1),
		"unknown OS":           strings.Replace(valid, "windows", "mobile", 1),
		"invalid day":          strings.Replace(valid, "2026-10-15", "2026-02-30", 1),
		"invalid semver":       strings.Replace(valid, "0.3.2", "0.3.2-01", 1),
		"extra JSON":           valid + "{}",
		"unexpected key":       strings.Replace(valid, `"windows"`, `"windows","category":"direct"`, 1),
		"invalid second event": strings.Replace(valid, `}]}`, `},{"kind":"task_created"}]}`, 1),
	} {
		t.Run(name, func(t *testing.T) {
			assertStatus(t, request(t, srv, eventsPath, []byte(payload), "application/json"), http.StatusBadRequest)
		})
	}
	assertStatus(t, request(t, srv, eventsPath, []byte(valid), "text/plain"), http.StatusUnsupportedMediaType)
	assertStatus(t, request(t, srv, eventsPath, []byte(valid+strings.Repeat(" ", maxRequestBytes)), "application/json"), http.StatusRequestEntityTooLarge)
	assertStatus(t, request(t, srv, eventsPath+"?name=value", []byte(valid), "application/json"), http.StatusBadRequest)
	assertStatus(t, request(t, srv, eventsPath, []byte(valid), "application/json"), http.StatusNoContent)
	if n := countRows(t, s, "SELECT COUNT(*) FROM events"); n != 1 {
		t.Fatalf("atomic validation left %d events, want 1", n)
	}
}

func TestRetentionAndClockSkew(t *testing.T) {
	now := testTime(t, "2026-10-15")
	s, _ := testStore(t, &now)
	srv := newService(s, false)
	id := identity{SchemaVersion: 1, InstallationID: testID(1), DeletionToken: testID(2)}
	batch := submission{identity: id, NoticeVersion: 1}
	for i, offset := range []int{-31, -30, 0, 1, 2} {
		batch.Events = append(batch.Events, event{ID: testID(10 + i), Day: now.AddDate(0, 0, offset).Format(dateLayout),
			AppVersion: "0.3.2", OS: "windows", Kind: "app_start"})
	}
	assertStatus(t, post(t, srv, eventsPath, batch), http.StatusNoContent)
	if n := countRows(t, s, "SELECT COUNT(*) FROM events"); n != 3 {
		t.Fatalf("accepted %d events, want 3 within the day window", n)
	}

	revoked := id
	revoked.InstallationID = testID(4)
	assertStatus(t, post(t, srv, deletePath, revoked), http.StatusNoContent)
	now = now.AddDate(0, 0, 31)
	if err := s.prune(context.Background()); err != nil {
		t.Fatal(err)
	}
	batch.identity = revoked
	// Only replay data within the original client clock-skew window.
	batch.Events = batch.Events[:len(batch.Events)-1]
	assertStatus(t, post(t, srv, eventsPath, batch), http.StatusGone)
	now = now.AddDate(0, 0, 1)
	if err := s.prune(context.Background()); err != nil {
		t.Fatal(err)
	}
	if n := countRows(t, s, "SELECT COUNT(*) FROM installations WHERE deleted_day IS NOT NULL"); n != 0 {
		t.Fatalf("expired tombstones remaining: %d", n)
	}
	assertStatus(t, post(t, srv, eventsPath, batch), http.StatusNoContent)
	if got := countRows(t, s, "SELECT COUNT(*) FROM installations"); got != 1 {
		t.Fatalf("stale-only batch retained installation proof: count=%d", got)
	}

	now = now.AddDate(0, 0, 58)
	if err := s.prune(context.Background()); err != nil {
		t.Fatal(err)
	}
	if got := countRows(t, s, "SELECT COUNT(*) FROM events"); got != 1 {
		t.Fatalf("event rows after first sweep: %d", got)
	}
	now = now.AddDate(0, 0, 1)
	if err := s.prune(context.Background()); err != nil {
		t.Fatal(err)
	}
	if got := countRows(t, s, "SELECT COUNT(*) FROM installations"); got != 0 {
		t.Fatalf("inactive installation proof still present: count=%d", got)
	}
}

func TestIngestOverloadPreservesErasureCapacity(t *testing.T) {
	now := testTime(t, "2026-10-15")
	s, _ := testStore(t, &now)
	srv := newService(s, false)
	for range cap(srv.eventSlots) {
		srv.eventSlots <- struct{}{}
	}
	assertStatus(t, request(t, srv, eventsPath, nil, "application/json"), http.StatusTooManyRequests)
	id := identity{SchemaVersion: 1, InstallationID: testID(1), DeletionToken: testID(2)}
	assertStatus(t, post(t, srv, deletePath, id), http.StatusNoContent)
}
