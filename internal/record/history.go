package record

import (
	"context"
	"database/sql"
	"encoding/json/v2"
	"errors"
	"fmt"
	"strconv"
	"time"

	"video-rename/internal/domain"
	"video-rename/internal/pagination"
	"video-rename/internal/storage"
	"video-rename/internal/timefmt"
)

// Success records use the attempt that produced the title; failures use the
// last request. Match both batch and entry, and leave non-model actions alone.
// Seek by entry explicitly: otherwise SQLite can scan the whole batch through
// UNIQUE(run,identity) once for every event when statistics are absent.
const historyAttemptJoin = ` LEFT JOIN model_attempts a ON (a.item,a.attempt)=(
	SELECT ma.item,ma.attempt FROM run_items i INDEXED BY item_entry JOIN model_attempts ma ON ma.item=i.id
	WHERE i.run=e.run AND i.entry=e.entry AND e.action='automatic'
	AND (e.category='failure' OR ma.status='success')
	ORDER BY i.id DESC,ma.attempt DESC LIMIT 1)`

// Reuse the existing UNIQUE(item,attempt) index for each entry's token totals,
// rather than scanning all token records in the batch for every displayed row.
const historyTokenFrom = ` FROM run_items i INDEXED BY item_entry
	JOIN token_usage_records t INDEXED BY sqlite_autoindex_token_usage_records_1 ON t.item=i.id
	WHERE i.entry=e.entry AND t.run=e.run`

// Resolve the latest outstanding rename in the same snapshot as the displayed
// events. Restore still checks the live file and target before changing anything.
const historyOperationJoin = ` LEFT JOIN operations h ON h.id=e.operation AND h.entry=e.entry
	LEFT JOIN entries current_entry ON current_entry.id=h.entry AND current_entry.present=1
	LEFT JOIN operations undo ON undo.id=(
		SELECT u.id FROM operations u WHERE h.undone=1 AND u.entry=h.entry
		AND u.undo_of=h.id AND u.status='committed' ORDER BY u.id DESC LIMIT 1)`

// History returns a filtered page of rename outcomes.
func (s *Store) History(ctx context.Context, q Query) (any, error) {
	return storage.ReadValue(ctx, s.db, func(tx *sql.Tx) (_ any, err error) {
		category := q.Get("category")
		if category != "success" && category != "failure" {
			return nil, domain.InvalidField("category", "invalid_choice")
		}
		modelSource := q.Get("model_source")
		if modelSource != "" && modelSource != "primary" && modelSource != "fallback" && modelSource != "unknown" {
			return nil, domain.InvalidField("model_source", "invalid_choice")
		}
		for _, key := range []string{"from", "to"} {
			if value := q.Get(key); value != "" {
				stamp, err := time.Parse(time.RFC3339Nano, value)
				if err != nil {
					return nil, domain.InvalidField(key, "invalid_date")
				}
				q.Set(key, timefmt.Format(stamp))
			}
		}
		run := int64(0)
		if q.Get("run") != "" {
			var err error
			run, err = strconv.ParseInt(q.Get("run"), 10, 64)
			if err != nil || run <= 0 {
				return nil, domain.InvalidField("run", "invalid_number")
			}
		}
		limit := number(q.Get("limit"))
		if limit != 50 && limit != 100 && limit != 200 {
			limit = 100
		}
		from := " FROM events e LEFT JOIN runs r ON r.id=e.run"
		where := " WHERE e.category=?"
		args := []any{category}
		if run > 0 {
			where += " AND e.run=?"
			args = append(args, run)
		}
		if search := q.Get("q"); search != "" {
			where += " AND instr(lower(e.old_path||e.new_path||e.message),lower(?))>0"
			args = append(args, search)
		}
		if action := q.Get("action"); action != "" {
			where += " AND e.action=?"
			args = append(args, action)
		}
		for _, bound := range []struct{ key, op string }{{"from", ">="}, {"to", "<="}} {
			if stamp := q.Get(bound.key); stamp != "" {
				where += " AND julianday(e.created)" + bound.op + "julianday(?)"
				args = append(args, stamp)
			}
		}
		countFrom := from
		if modelSource != "" {
			countFrom += historyAttemptJoin
			where += " AND e.action='automatic'"
			if modelSource == "unknown" {
				where += " AND a.item IS NULL"
			} else {
				where += " AND a.fallback=?"
				args = append(args, modelSource == "fallback")
			}
		}
		// Count exactly the candidates of AllRetryableFailures in this read snapshot.
		// The partial entry index keeps this independent of diagnostic payload sizes.
		var retryable, total int64
		if category == "failure" {
			if err := tx.QueryRowContext(ctx,
				"SELECT COUNT(*) FROM events WHERE category='failure' AND action='automatic' AND entry>0",
			).Scan(&retryable); err != nil {
				return nil, fmt.Errorf("count retryable failures: %w", err)
			}
		}
		if err := tx.QueryRowContext(ctx, "SELECT COUNT(*)"+countFrom+where, args...).Scan(&total); err != nil {
			return nil, err
		}
		offset := pagination.Offset(number(q.Get("offset")), total, limit)
		// octet_length can read payload sizes without loading large text fields.
		const columns = `SELECT e.id,e.category,e.action,e.entry,e.operation,e.run,e.old_path,e.new_path,e.message,e.created,
			COALESCE(r.config_summary,''),COALESCE(a.model_config_title,r.model_config_title,''),COALESCE(a.model,''),a.fallback,
			octet_length(e.raw_request)>0,octet_length(e.raw_response)>0,octet_length(e.processing_log)>0,
			COALESCE((SELECT SUM(t.tokens)` + historyTokenFrom + `),0),
			COALESCE((SELECT MAX(t.estimated_records)` + historyTokenFrom + `),0),
			COALESCE(e.category='success' AND current_entry.name=h.new_name AND h.id=(
				SELECT latest.id FROM operations latest WHERE latest.entry=h.entry
				AND latest.status='committed' AND latest.undone=0 AND latest.undo_of=0
				ORDER BY latest.id DESC LIMIT 1),0),
			COALESCE(h.undone,0), COALESCE(undo.id,0), COALESCE(undo.created,''),
			CASE WHEN e.category='failure' AND e.action='manual' THEN COALESCE(h.new_name,'') ELSE '' END,COALESCE(o.new_name,''),COALESCE(o.status,''),COALESCE(i.identity!='' AND i.original_path!='',0)`
		rows, err := tx.QueryContext(ctx, columns+from+historyAttemptJoin+historyOperationJoin+failureItemJoin+where+" ORDER BY e.id DESC LIMIT ? OFFSET ?", append(args, limit, offset)...)
		if err != nil {
			return nil, err
		}
		defer func() { err = errors.Join(err, rows.Close()) }()
		out := []map[string]any{}
		for rows.Next() {
			var id, entry, op, run int64
			var cat, action, old, new, created, summary, modelTitle, attemptModel string
			var msg domain.Record
			var fallback sql.NullBool
			var hasRequest, hasResponse, hasProcessingLog bool
			var canRestore, undone bool
			var restoreID int64
			var restoredAt, attemptedName, generated, operationStatus string
			var hasSource bool
			var tokens, tokenEstimated int64
			if err = rows.Scan(&id, &cat, &action, &entry, &op, &run, &old, &new, &msg, &created, &summary, &modelTitle, &attemptModel, &fallback,
				&hasRequest, &hasResponse, &hasProcessingLog, &tokens, &tokenEstimated,
				&canRestore, &undone, &restoreID, &restoredAt, &attemptedName, &generated, &operationStatus, &hasSource); err != nil {
				return nil, err
			}
			var snapshot struct {
				Model        string `json:"model"`
				SavedRenames int    `json:"saved_renames"`
			}
			if summary != "" {
				if err := json.Unmarshal([]byte(summary), &snapshot); err != nil {
					return nil, fmt.Errorf("decode run summary: %w", err)
				}
			}
			modelSource := ""
			if action == "automatic" {
				modelSource = "unknown"
				if fallback.Valid {
					snapshot.Model = attemptModel
					modelSource = "primary"
					if fallback.Bool {
						modelSource = "fallback"
					}
				}
			}
			item := map[string]any{
				"id": id, "category": cat, "action": action, "entry": entry, "operation": op, "run": run,
				"old_path": old, "new_path": new, "created": created, "model": snapshot.Model,
				"model_config_title": modelTitle, "model_source": modelSource, "tokens": tokens,
				"token_estimated": tokenEstimated > 0, "has_request": hasRequest,
				"has_response": hasResponse, "has_processing_log": hasProcessingLog,
				"can_restore": canRestore, "undone": undone,
			}
			if action == "automatic" && snapshot.SavedRenames > 0 && !fallback.Valid && (snapshot.Model == "" || op > 0 || operationStatus != "" || msg.Details["attempted_name"] != nil) {
				item["reused_name"] = true
				item["model"], item["model_config_title"] = "", ""
			}
			if restoreID > 0 {
				item["restore_operation"], item["restored_at"] = restoreID, restoredAt
			}
			if cat == "failure" && action == "automatic" {
				mode, name := failureRetry(msg, generated, operationStatus)
				if mode == "rename" && !hasSource {
					mode = "blocked"
				}
				item["retry_mode"] = mode
				attemptedName = name
			}
			if attemptedName != "" {
				item["attempted_name"] = attemptedName
			}
			if !msg.IsZero() {
				item["error"] = msg
			}
			out = append(out, item)
		}
		if err := rows.Err(); err != nil {
			return nil, err
		}
		return map[string]any{"items": out, "total": total, "retryable_total": retryable, "offset": offset, "limit": limit}, nil
	})
}
