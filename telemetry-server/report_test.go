package main

import (
	"bytes"
	"context"
	"encoding/csv"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestReportCohortsAndReadOnlyDB(t *testing.T) {
	now := testTime(t, "2026-10-01")
	s, path := testStore(t, &now)
	appVersion := "0.3.2"
	srv := newService(s, false)
	addProfile := func(n int, os, profile string, firstDay int, successDays ...int) {
		id := identity{SchemaVersion: 1, InstallationID: testID(n), DeletionToken: testID(n + 100)}
		makeEvent := func(id int, day int, kind string) event {
			return event{ID: testID(id), Day: now.AddDate(0, 0, day).Format(dateLayout), AppVersion: appVersion, OS: os, Kind: kind}
		}
		start := makeEvent(n+1000, firstDay, "app_start")
		first := makeEvent(n+2000, firstDay, "first_run")
		first.Profile = profile
		events := []event{start, first}
		for index, successDay := range successDays {
			success := makeEvent(n+3000+index*100, successDay, "task_succeeded")
			success.TaskID, success.Category = testID(n+5000+index*100), "direct"
			success.AppVersion = "0.3.3"
			events = append(events, success)
		}
		assertStatus(t, post(t, srv, eventsPath, submission{identity: id, NoticeVersion: 1, Events: events}), 204)
	}
	addProfile(1, "windows", "new_profile", -25, -25, -17) // day 8 repeat
	addProfile(2, "windows", "new_profile", -22, -16, -9)  // day 7 after activation, outside repeat window
	addProfile(3, "windows", "new_profile", -10, -8, -4)   // repeat window incomplete
	addProfile(4, "macos", "new_profile", -5, -3)          // activation window incomplete
	addProfile(5, "macos", "existing_profile", -20, -15)
	addProfile(6, "linux", "unknown", -3)
	addProfile(7, "windows", "new_profile", -25, -18) // first success on day 7, outside activation window

	opts, err := reportOptionsFromFlags("2026-09-01", "2026-09-30", "", "csv", now)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	reader, err := openDatabase(ctx, path, true)
	if err != nil {
		t.Fatal(err)
	}
	defer reader.Close()
	if _, err := reader.Exec("DELETE FROM events"); err == nil {
		t.Fatal("report database accepted write")
	}

	result := func(opts reportOptions) [][]string {
		t.Helper()
		var out bytes.Buffer
		if err := writeReport(ctx, reader, &out, opts); err != nil {
			t.Fatal(err)
		}
		records, err := csv.NewReader(strings.NewReader(out.String())).ReadAll()
		if err != nil {
			t.Fatal(err)
		}
		return records
	}
	records := result(opts)
	if len(records) != 2 {
		t.Fatalf("report rows: %v", records)
	}
	want := []int{5, 1, 1, 7, 7, 7, 6, 0, 9, 0, 0, 4, 4, 3, 2, 1}
	for index := range want {
		column := 3 + len(reportDimensions) + index
		got, err := strconv.Atoi(records[1][column])
		if err != nil || got != want[index] {
			t.Errorf("%s: got %d, want %d, %v", records[0][column], got, want[index], err)
		}
	}
	opts.dimensions["version"] = true
	opts.dimensions["category"] = true
	records = result(opts)
	if len(records) != 3 || records[1][5] != "0.3.2" || records[1][6] != "" || records[2][5] != "0.3.3" || records[2][6] != "direct" {
		t.Fatalf("report did not group activity by event properties and cohorts by profile properties: %v", records)
	}

	opts.from = time.Date(2026, 9, 6, 0, 0, 0, 0, time.UTC).Format(dateLayout)
	opts.to = opts.from
	opts.dimensions = nil
	records = result(opts)
	if len(records) != 2 || records[1][len(records[1])-1] != "1" {
		t.Fatalf("repeat outside report range did not count for cohort: %v", records)
	}
}
