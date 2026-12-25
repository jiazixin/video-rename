package record

import (
	"database/sql"
	"path/filepath"
	"strings"
	"testing"

	"video-rename/internal/storage"
)

func TestHistoryModelSourceSeeksByEntry(t *testing.T) {
	db, err := storage.Open(t.Context(), filepath.Join(t.TempDir(), "history.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for _, category := range []string{"success", "failure"} {
		for _, source := range []string{"primary", "fallback", "unknown"} {
			t.Run(category+"/"+source, func(t *testing.T) {
				if err := db.View(t.Context(), func(tx *sql.Tx) error {
					query := "EXPLAIN QUERY PLAN SELECT COUNT(*) FROM events e" + historyAttemptJoin + " WHERE e.category=? AND e.action='automatic'"
					args := []any{category}
					if source == "unknown" {
						query += " AND a.item IS NULL"
					} else {
						query += " AND a.fallback=?"
						args = append(args, source == "fallback")
					}
					rows, err := tx.QueryContext(t.Context(), query, args...)
					if err != nil {
						t.Fatal(err)
					}
					defer rows.Close()
					var plan strings.Builder
					for rows.Next() {
						var id, parent, unused int
						var detail string
						if err := rows.Scan(&id, &parent, &unused, &detail); err != nil {
							t.Fatal(err)
						}
						plan.WriteString(detail + "\n")
					}
					if err := rows.Err(); err != nil {
						t.Fatal(err)
					}
					if !strings.Contains(plan.String(), "item_entry (entry=?)") {
						t.Fatalf("model source lookup must seek by entry rather than scan the batch:\n%s", plan.String())
					}
					return nil
				}); err != nil {
					t.Fatal(err)
				}
			})
		}
	}
}

func TestHistoryTokenTotalsSeekByItem(t *testing.T) {
	db, err := storage.Open(t.Context(), filepath.Join(t.TempDir(), "history.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := db.View(t.Context(), func(tx *sql.Tx) error {
		for _, aggregate := range []string{"SUM(t.tokens)", "MAX(t.estimated_records)"} {
			rows, err := tx.QueryContext(t.Context(), "EXPLAIN QUERY PLAN SELECT (SELECT "+aggregate+historyTokenFrom+") FROM events e WHERE e.category='success' ORDER BY e.id DESC LIMIT 100")
			if err != nil {
				t.Fatal(err)
			}
			var plan strings.Builder
			for rows.Next() {
				var id, parent, unused int
				var detail string
				if err := rows.Scan(&id, &parent, &unused, &detail); err != nil {
					rows.Close()
					t.Fatal(err)
				}
				plan.WriteString(detail + "\n")
			}
			err = rows.Err()
			rows.Close()
			if err != nil {
				t.Fatal(err)
			}
			if !strings.Contains(plan.String(), "item_entry (entry=?)") || !strings.Contains(plan.String(), "sqlite_autoindex_token_usage_records_1 (item=?)") {
				t.Fatalf("token totals must seek by entry and item rather than scan the batch:\n%s", plan.String())
			}
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
}

func TestHistoryRetryScopeAndDiagnostics(t *testing.T) {
	db, err := storage.Open(t.Context(), filepath.Join(t.TempDir(), "history.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	err = db.Write(t.Context(), func(tx *sql.Tx) error {
		_, err := tx.ExecContext(t.Context(), `INSERT INTO events(category,action,entry,old_path,raw_request,raw_response,processing_log,created) VALUES
			('failure','automatic',10,'visible','request','','diagnostic','2026-10-01T00:00:00Z'),
			('failure','automatic',10,'other','','response','','2026-10-01T00:00:00Z'),
			('failure','automatic',0,'no entry','','','','2026-10-01T00:00:00Z'),
			('failure','manual',11,'manual','','','','2026-10-01T00:00:00Z'),
			('success','automatic',12,'success','','response','','2026-10-01T00:00:00Z')`)
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	store := New(db)
	candidates, skipped, err := store.AllRetryableFailures(t.Context())
	if err != nil || len(candidates) != 2 || skipped != 2 {
		t.Fatalf("retry candidates %v, skipped %d: %v", candidates, skipped, err)
	}
	for _, tc := range []struct {
		category, query               string
		retryable, matches            int64
		request, response, processing bool
	}{
		{"failure", "visible", 2, 1, true, false, true},
		{"failure", "missing", 2, 0, false, false, false},
		{"failure", "manual", 2, 1, false, false, false},
		{"success", "success", 0, 1, false, true, false},
	} {
		page, err := store.History(t.Context(), Query{"category": {tc.category}, "q": {tc.query}})
		if err != nil {
			t.Fatal(err)
		}
		result := page.(map[string]any)
		if result["retryable_total"] != tc.retryable || result["total"] != tc.matches {
			t.Fatalf("unexpected totals for %s: %v", tc.query, result)
		}
		for _, row := range result["items"].([]map[string]any) {
			if row["has_request"] != tc.request || row["has_response"] != tc.response || row["has_processing_log"] != tc.processing {
				t.Fatalf("unexpected diagnostic flags for %s: %v", tc.query, row)
			}
			for _, field := range []string{"raw_request", "raw_response", "processing_log"} {
				if _, exists := row[field]; exists {
					t.Fatalf("list returned raw field %s", field)
				}
			}
		}
	}
}

func TestHistoryShowsLatestRestoreAndAttemptedName(t *testing.T) {
	db, err := storage.Open(t.Context(), filepath.Join(t.TempDir(), "history.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	err = db.Write(t.Context(), func(tx *sql.Tx) error {
		_, err := tx.ExecContext(t.Context(), `
			INSERT INTO entries(id,name,kind,identity,size,mtime_ns,observed)
			VALUES (1,'root','directory','dir',0,0,'now'),(2,'c.mp4','file','target',8,20,'now');
			INSERT INTO operations(id,entry,parent,old_name,new_name,identity,size,mtime_ns,kind,source,status,undo_of,undone,request_key,created) VALUES
				(1,2,1,'a.mp4','b.mp4','target',8,20,'file','manual','committed',0,0,'first','a'),
				(2,2,1,'b.mp4','c.mp4','target',8,20,'file','manual','committed',0,0,'latest','b'),
				(3,2,1,'c.mp4','d.mp4','target',8,20,'file','automatic','committed',0,1,'undone','c'),
				(4,2,1,'d.mp4','c.mp4','target',8,20,'file','restore','committed',3,0,'undo','2026-10-01T08:30:00Z'),
				(5,2,1,'c.mp4','taken.mp4','target',8,20,'file','manual','failed',0,0,'failed','e');
			INSERT INTO events(category,action,entry,operation,created)
			SELECT CASE status WHEN 'failed' THEN 'failure' ELSE 'success' END,source,entry,id,created FROM operations;`)
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	read := func(category string) []map[string]any {
		t.Helper()
		page, err := New(db).History(t.Context(), Query{"category": {category}})
		if err != nil {
			t.Fatal(err)
		}
		return page.(map[string]any)["items"].([]map[string]any)
	}
	rows := read("success")
	if len(rows) != 4 {
		t.Fatalf("expected four committed operations, got %d", len(rows))
	}
	for _, row := range rows {
		if row["can_restore"] != (row["operation"] == int64(2)) {
			t.Fatalf("incorrect eligibility: %v", row)
		}
		if row["operation"] == int64(3) && (row["undone"] != true || row["restore_operation"] != int64(4) || row["restored_at"] != "2026-10-01T08:30:00Z") {
			t.Fatalf("missing restore evidence: %v", row)
		}
	}
	failures := read("failure")
	if len(failures) != 1 || failures[0]["attempted_name"] != "taken.mp4" || failures[0]["new_path"] != "" || failures[0]["can_restore"] != false {
		t.Fatalf("invalid failure details: %v", failures)
	}
	if err := db.Write(t.Context(), func(tx *sql.Tx) error {
		_, err := tx.ExecContext(t.Context(), "UPDATE entries SET present=0 WHERE id=2")
		return err
	}); err != nil {
		t.Fatal(err)
	}
	for _, row := range read("success") {
		if row["can_restore"] != false {
			t.Fatalf("missing entry offered for restore: %v", row)
		}
	}
}
