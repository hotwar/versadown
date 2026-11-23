package main

import (
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"regexp"
	"strings"
	"time"
)

const (
	maxRequestBytes = 32 * 1024
	maxBatchEvents  = 50
	maxOfflineDays  = 30
	retentionDays   = 90
	tombstoneDays   = 32
	dateLayout      = "2006-01-02"
)

var (
	randomID = regexp.MustCompile("^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")
	semver   = regexp.MustCompile(`^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?(\+[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$`)
	numeric  = regexp.MustCompile("^[0-9]+$")
)

type identity struct {
	SchemaVersion  int    `json:"schema_version"`
	InstallationID string `json:"installation_id"`
	DeletionToken  string `json:"deletion_token"`
}

type submission struct {
	identity
	NoticeVersion int     `json:"notice_version"`
	Events        []event `json:"events"`
}

type event struct {
	ID         string `json:"id"`
	Day        string `json:"day"`
	AppVersion string `json:"app_version"`
	OS         string `json:"os"`
	Kind       string `json:"kind"`
	Profile    string `json:"profile,omitempty"`
	TaskID     string `json:"task_id,omitempty"`
	Category   string `json:"category,omitempty"`
}

func (id identity) valid() bool {
	return id.SchemaVersion == 1 && randomID.MatchString(id.InstallationID) &&
		randomID.MatchString(id.DeletionToken) && id.InstallationID != id.DeletionToken
}

func (batch submission) valid() bool {
	if !batch.identity.valid() || batch.NoticeVersion != 1 || len(batch.Events) == 0 || len(batch.Events) > maxBatchEvents {
		return false
	}
	for _, event := range batch.Events {
		if !event.valid() {
			return false
		}
	}
	return true
}

func (event event) valid() bool {
	if !randomID.MatchString(event.ID) || !validAppVersion(event.AppVersion) {
		return false
	}
	if _, err := time.Parse(dateLayout, event.Day); err != nil {
		return false
	}
	switch event.OS {
	case "windows", "macos", "linux":
	default:
		return false
	}
	switch event.Kind {
	case "first_run":
		return (event.Profile == "new_profile" || event.Profile == "existing_profile" || event.Profile == "unknown") &&
			event.TaskID == "" && event.Category == ""
	case "app_start":
		return event.Profile == "" && event.TaskID == "" && event.Category == ""
	case "task_created", "task_succeeded", "task_failed", "task_cancelled":
		return event.Profile == "" && randomID.MatchString(event.TaskID) && validCategory(event.Category)
	}
	return false
}

func validCategory(value string) bool {
	switch value {
	case "direct", "cloud", "web_video", "torrent", "magnet", "ed2k", "other":
		return true
	}
	return false
}

func validAppVersion(value string) bool {
	if len(value) > 64 || !semver.MatchString(value) {
		return false
	}
	withoutBuild, _, _ := strings.Cut(value, "+")
	_, prerelease, _ := strings.Cut(withoutBuild, "-")
	for _, identifier := range strings.Split(prerelease, ".") {
		if len(identifier) > 1 && identifier[0] == '0' && numeric.MatchString(identifier) {
			return false
		}
	}
	return true
}

func validDayRange(now time.Time) (oldest, newest string) {
	utc := now.UTC()
	return utc.AddDate(0, 0, -maxOfflineDays).Format(dateLayout), utc.AddDate(0, 0, 1).Format(dateLayout)
}

func readJSON(w http.ResponseWriter, r *http.Request, value any) int {
	if r.ContentLength > maxRequestBytes {
		return http.StatusRequestEntityTooLarge
	}
	mimeType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || mimeType != "application/json" || r.Header.Get("Content-Encoding") != "" {
		return http.StatusUnsupportedMediaType
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxRequestBytes)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(value); err != nil {
		var size *http.MaxBytesError
		if errors.As(err, &size) {
			return http.StatusRequestEntityTooLarge
		}
		return http.StatusBadRequest
	}
	var extra json.RawMessage
	err = decoder.Decode(&extra)
	var size *http.MaxBytesError
	if errors.As(err, &size) {
		return http.StatusRequestEntityTooLarge
	}
	if err != io.EOF {
		return http.StatusBadRequest
	}
	return 0
}
