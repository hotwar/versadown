package main

import (
	"bytes"
	"context"
	"encoding/json"
	"strings"
	"testing"
)

func TestExportInstallationVerifiesProof(t *testing.T) {
	now := testTime(t, "2026-10-15")
	s, dbPath := testStore(t, &now)
	srv := newService(s, false)
	id := identity{SchemaVersion: 1, InstallationID: testID(1), DeletionToken: testID(2)}
	batch := submission{identity: id, NoticeVersion: 1, Events: []event{
		{ID: testID(10), Day: "2026-10-15", AppVersion: "0.3.2", OS: "windows", Kind: "app_start"},
	}}
	assertStatus(t, post(t, srv, eventsPath, batch), 204)
	otherID := identity{SchemaVersion: 1, InstallationID: testID(21), DeletionToken: testID(22)}
	batch.identity = otherID
	batch.Events[0].ID = testID(20)
	assertStatus(t, post(t, srv, eventsPath, batch), 204)

	export := func(id identity) (string, error) {
		t.Helper()
		data, err := json.Marshal(id)
		if err != nil {
			t.Fatal(err)
		}
		var out bytes.Buffer
		err = exportInstallation(context.Background(), dbPath, bytes.NewReader(data), &out)
		return out.String(), err
	}
	result, err := export(id)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(result, testID(10)) || !strings.Contains(result, `"notice_version":1`) ||
		strings.Contains(result, testID(20)) || strings.Contains(result, id.DeletionToken) {
		t.Fatalf("unexpected export: %s", result)
	}
	bad := id
	bad.DeletionToken = testID(3)
	result, err = export(bad)
	if err == nil || result != "" {
		t.Fatal("bad proof returned export", err)
	}
	assertStatus(t, post(t, srv, deletePath, id), 204)
	result, err = export(id)
	if err != nil || !strings.Contains(result, `"withdrawn":true`) || !strings.Contains(result, `"events":[]`) {
		t.Fatalf("withdrawn export=%q, err=%v", result, err)
	}
}
