package main

import (
	"context"
	"database/sql"
	"encoding/csv"
	"errors"
	"fmt"
	"io"
	"strconv"
	"strings"
	"time"
)

type reportOptions struct {
	from, to, lastCompleteDay, format string
	dimensions                        map[string]bool
}

var reportDimensions = [...]string{"day", "os", "version", "category"}
var reportCounts = [...]string{
	"new_profiles", "existing_profiles", "unknown_profiles",
	"reporting_installations", "starts", "started_installations", "successful_installations",
	"created_tasks", "succeeded_events", "failed_events", "cancelled_events",
	"activation_7d_observed", "activation_7d_eligible", "activation_7d_among_eligible",
	"repeat_8_14d_eligible", "repeat_8_14d",
}

func reportOptionsFromFlags(from, to, group, format string, now time.Time) (reportOptions, error) {
	if _, err := time.Parse(dateLayout, from); err != nil {
		return reportOptions{}, errors.New("from must be a UTC date in YYYY-MM-DD format")
	}
	if _, err := time.Parse(dateLayout, to); err != nil {
		return reportOptions{}, errors.New("to must be a UTC date in YYYY-MM-DD format")
	}
	if from > to || to > now.UTC().Format(dateLayout) {
		return reportOptions{}, errors.New("report dates must be ordered and no later than the current UTC day")
	}
	if format != "summary" && format != "csv" {
		return reportOptions{}, errors.New("format must be summary or csv")
	}
	dimensions := make(map[string]bool)
	if group != "" {
		for _, dimension := range strings.Split(group, ",") {
			switch dimension {
			case "day", "os", "version", "category":
				if dimensions[dimension] {
					return reportOptions{}, errors.New("duplicate report dimension")
				}
				dimensions[dimension] = true
			default:
				return reportOptions{}, errors.New("group may contain day,os,version,category")
			}
		}
	}
	return reportOptions{
		from: from, to: to, lastCompleteDay: now.UTC().AddDate(0, 0, -1).Format(dateLayout),
		format: format, dimensions: dimensions,
	}, nil
}

func writeReport(ctx context.Context, db *sql.DB, out io.Writer, options reportOptions) error {
	columns := make([]string, 0, len(reportDimensions))
	for index, dimension := range reportDimensions {
		column := "''"
		if options.dimensions[dimension] {
			column = [...]string{"day", "os", "app_version", "category"}[index]
		}
		columns = append(columns, column+" AS report_"+dimension)
	}
	query := fmt.Sprintf(reportQuery, strings.Join(columns, ", "))
	rows, err := db.QueryContext(ctx, query, options.from, options.to, options.lastCompleteDay)
	if err != nil {
		return err
	}
	defer rows.Close()
	if options.format == "csv" {
		return writeReportCSV(out, rows, options)
	}
	return writeReportSummary(out, rows, options)
}

// Both activity and cohort metrics use the first four report columns as a group key.
// Download activity is grouped by the event's date/version/OS, while activation and
// repeat use are attributed to the first_run date/version/OS of the new profile.
const reportQuery = `
WITH selected AS (
    SELECT *, %s FROM events WHERE day BETWEEN ?1 AND ?2
),
usage AS (
    SELECT report_day, report_os, report_version, report_category,
           SUM(kind = 'first_run' AND profile = 'new_profile') AS new_profiles,
           SUM(kind = 'first_run' AND profile = 'existing_profile') AS existing_profiles,
           SUM(kind = 'first_run' AND profile = 'unknown') AS unknown_profiles,
           COUNT(DISTINCT installation_id) AS reporting_installations,
           SUM(kind = 'app_start') AS starts,
           COUNT(DISTINCT CASE WHEN kind = 'app_start' THEN installation_id END) AS started_installations,
           COUNT(DISTINCT CASE WHEN kind = 'task_succeeded' THEN installation_id END) AS successful_installations,
           SUM(kind = 'task_created') AS created_tasks,
           SUM(kind = 'task_succeeded') AS succeeded_events,
           SUM(kind = 'task_failed') AS failed_events,
           SUM(kind = 'task_cancelled') AS cancelled_events
    FROM selected
    GROUP BY report_day, report_os, report_version, report_category
),
activation AS (
    SELECT day, report_day, report_os, report_version, report_category, installation_id,
        (SELECT MIN(success.day) FROM events AS success
         WHERE success.installation_id = selected.installation_id
         AND success.kind = 'task_succeeded'
         AND success.day BETWEEN selected.day AND MIN(DATE(selected.day, '+6 days'), ?3)) AS activated
    FROM selected WHERE kind = 'first_run' AND profile = 'new_profile'
),
cohorts AS (
    SELECT report_day, report_os, report_version, report_category,
           SUM(activated IS NOT NULL) AS activation_7d_observed,
           SUM(DATE(day, '+6 days') <= ?3) AS activation_7d_eligible,
           SUM(activated IS NOT NULL AND DATE(day, '+6 days') <= ?3) AS activation_7d_among_eligible,
           SUM(activated IS NOT NULL AND DATE(activated, '+14 days') <= ?3) AS repeat_8_14d_eligible,
           SUM(activated IS NOT NULL AND DATE(activated, '+14 days') <= ?3 AND EXISTS(
               SELECT 1 FROM events AS repeat
               WHERE repeat.installation_id = activation.installation_id
               AND repeat.kind = 'task_succeeded'
               AND repeat.day BETWEEN DATE(activated, '+8 days') AND DATE(activated, '+14 days')
           )) AS repeat_8_14d
    FROM activation
    GROUP BY report_day, report_os, report_version, report_category
)
SELECT usage.*,
       COALESCE(activation_7d_observed, 0), COALESCE(activation_7d_eligible, 0),
       COALESCE(activation_7d_among_eligible, 0), COALESCE(repeat_8_14d_eligible, 0),
       COALESCE(repeat_8_14d, 0)
FROM usage LEFT JOIN cohorts USING (report_day, report_os, report_version, report_category)
ORDER BY report_day, report_os, report_version, report_category`

type reportRow struct {
	dimensions [len(reportDimensions)]string
	counts     [len(reportCounts)]int64
}

func (row *reportRow) scan(rows *sql.Rows) error {
	fields := make([]any, 0, len(row.dimensions)+len(row.counts))
	for index := range row.dimensions {
		fields = append(fields, &row.dimensions[index])
	}
	for index := range row.counts {
		fields = append(fields, &row.counts[index])
	}
	return rows.Scan(fields...)
}

func writeReportCSV(out io.Writer, rows *sql.Rows, options reportOptions) error {
	writer := csv.NewWriter(out)
	header := append([]string{"from_utc", "to_utc", "last_complete_day_utc"}, reportDimensions[:]...)
	header = append(header, reportCounts[:]...)
	if err := writer.Write(header); err != nil {
		return err
	}
	for rows.Next() {
		var row reportRow
		if err := row.scan(rows); err != nil {
			return err
		}
		record := append([]string{options.from, options.to, options.lastCompleteDay}, row.dimensions[:]...)
		for _, value := range row.counts {
			record = append(record, strconv.FormatInt(value, 10))
		}
		if err := writer.Write(record); err != nil {
			return err
		}
	}
	writer.Flush()
	return errors.Join(rows.Err(), writer.Error())
}

func writeReportSummary(out io.Writer, rows *sql.Rows, options reportOptions) error {
	if _, err := fmt.Fprintf(out,
		"VersaDown voluntary usage statistics, UTC %s through %s (inclusive)\nLast complete UTC day at query time: %s. Offline delivery can revise counts.\n",
		options.from, options.to, options.lastCompleteDay); err != nil {
		return err
	}
	hasRows := false
	for rows.Next() {
		hasRows = true
		var row reportRow
		if err := row.scan(rows); err != nil {
			return err
		}
		var label []string
		for index, dimension := range reportDimensions {
			if options.dimensions[dimension] {
				value := row.dimensions[index]
				if value == "" {
					value = "(none)"
				}
				label = append(label, dimension+"="+value)
			}
		}
		if len(label) == 0 {
			label = []string{"Total"}
		}
		n := row.counts
		if _, err := fmt.Fprintf(out, "\n%s\n"+
			"  First reports: %d new profiles, %d existing profiles, %d unknown\n"+
			"  Activity: %d reporting installations, %d starts across %d installations, %d installations succeeding\n"+
			"  Downloads: %d created, %d succeeded / %d failed / %d cancelled events\n"+
			"  7-day activation: %d observed; %d / %d profiles with a complete window\n"+
			"  Repeat use 8–14 days after activation: %d / %d activated profiles with a complete window\n",
			strings.Join(label, ", "), n[0], n[1], n[2], n[3], n[4], n[5], n[6], n[7], n[8], n[9], n[10],
			n[11], n[13], n[12], n[15], n[14]); err != nil {
			return err
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if !hasRows {
		_, err := fmt.Fprintln(out, "No events in the selected period.")
		return err
	}
	return nil
}
