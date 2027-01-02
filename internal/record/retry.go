package record

import (
	"context"
	"database/sql"
	"errors"
	"path/filepath"
	"strings"

	"video-rename/internal/domain"
)

// RetryRecord identifies a prior automatic operation.
type RetryRecord struct {
	ID, Entry, Operation int64
	Mode                 string
	Saved                domain.SavedRename
}

// Match the event to the original job, never the latest rename for the entry.
// An automatic failure has no events.operation even when a journal exists.
const failureItemJoin = ` LEFT JOIN run_items i ON i.id=(
	SELECT ri.id FROM run_items ri INDEXED BY item_entry
	WHERE e.category='failure' AND e.action='automatic' AND ri.entry=e.entry AND ri.run=e.run
	ORDER BY ri.id DESC LIMIT 1)` + runItemOperation

const retryColumns = `e.id,e.entry,e.operation,e.message,COALESCE(o.new_name,''),COALESCE(o.status,''),
	COALESCE(i.original_path,''),COALESCE(i.identity,''),COALESCE(i.size,0),COALESCE(i.mtime_ns,0)`

func failureRetry(msg domain.Record, name, status string) (string, string) {
	if name == "" {
		name, _ = msg.Details["attempted_name"].(string)
	}
	if target, ok := msg.Details["to"].(string); msg.Code == "rename_failed" && ok && target != "" {
		name = filepath.Base(target)
	}
	if status != "" && status != "failed" {
		return "blocked", name
	}
	if name != "" {
		return "rename", name
	}
	if strings.HasPrefix(msg.Code, "rename_") || msg.Code == "journal_source_changed" {
		return "blocked", ""
	}
	return "model", ""
}

func scanRetry(row interface{ Scan(...any) error }, category string) (RetryRecord, error) {
	var r RetryRecord
	var raw, name, status, path string
	err := row.Scan(&r.ID, &r.Entry, &r.Operation, &raw, &name, &status, &path, &r.Saved.Identity, &r.Saved.Size, &r.Saved.ModifiedNS)
	if err != nil || category == "success" {
		return r, err
	}
	msg, err := domain.ParseRecord(raw)
	if err != nil {
		// A damaged record cannot authorize a new model request.
		r.Mode = "blocked"
		return r, nil
	}
	r.Mode, r.Saved.Name = failureRetry(msg, name, status)
	_, r.Saved.Original = splitRunPath(path)
	if r.Mode == "rename" && (r.Saved.Identity == "" || r.Saved.Original == "") {
		r.Mode = "blocked"
	}
	return r, nil
}

// RetryProblem describes a record that cannot be retried.
type RetryProblem struct {
	Record int64         `json:"record,omitzero"`
	Files  int           `json:"files,omitzero"`
	Error  domain.Record `json:"error"`
}

// AllRetryableFailures lists every automatic failure with a file; other
// failures are counted as skipped.
func (s *Store) AllRetryableFailures(ctx context.Context) (records []RetryRecord, skipped int, err error) {
	err = s.db.View(ctx, func(tx *sql.Tx) (err error) {
		if err := tx.QueryRowContext(ctx, "SELECT count(*) FROM events WHERE category='failure' AND (action!='automatic' OR entry<=0)").Scan(&skipped); err != nil {
			return err
		}
		rows, err := tx.QueryContext(ctx, "SELECT "+retryColumns+" FROM events e"+failureItemJoin+" WHERE e.category='failure' AND e.action='automatic' AND e.entry>0 ORDER BY e.id DESC")
		if err != nil {
			return err
		}
		defer func() { err = errors.Join(err, rows.Close()) }()
		for rows.Next() {
			record, err := scanRetry(rows, "failure")
			if err != nil {
				return err
			}
			records = append(records, record)
		}
		return rows.Err()
	})
	return
}

// ChosenRetryRecords loads the chosen automatic records of one category and
// reports the ones that cannot be retried.
func (s *Store) ChosenRetryRecords(ctx context.Context, ids []int64, category string) (records []RetryRecord, problems []RetryProblem, err error) {
	for _, id := range ids {
		var record RetryRecord
		err := s.db.View(ctx, func(tx *sql.Tx) error {
			row := tx.QueryRowContext(ctx, "SELECT "+retryColumns+" FROM events e"+failureItemJoin+" WHERE e.id=? AND e.category=? AND e.action='automatic' AND e.entry>0", id, category)
			var err error
			record, err = scanRetry(row, category)
			return err
		})
		if errors.Is(err, sql.ErrNoRows) {
			problems = append(problems, RetryProblem{Record: id, Error: domain.Record{Code: "record_not_retryable", Message: "record does not exist or cannot be retried automatically"}})
			continue
		}
		if err != nil {
			return nil, nil, err
		}
		records = append(records, record)
	}
	return records, problems, nil
}
