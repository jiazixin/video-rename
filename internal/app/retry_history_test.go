package app

import (
	"context"
	"database/sql"
	"encoding/json/v2"
	"errors"
	"fmt"
	"log/slog"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync/atomic"
	"testing"

	"video-rename/internal/config"
	"video-rename/internal/domain"
	"video-rename/internal/job"
	"video-rename/internal/library"
	modelstore "video-rename/internal/model"
	"video-rename/internal/storage"
	"video-rename/internal/systemsetting"
)

func TestRetryHistoryRejectsUnsupportedAndKeepsFailures(t *testing.T) {
	a, err := New(t.Context(), &config.Config{CacheDir: t.TempDir(), MediaDirs: []string{t.TempDir()}, DataDir: t.TempDir(), Auth: config.AuthConfig{Username: "admin", Password: "test-password-123"}}, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	defer shutdown(t, a)
	if _, err = storage.WriteValue(t.Context(), a.db, func(tx *sql.Tx) (sql.Result, error) {
		return tx.ExecContext(t.Context(), "INSERT INTO events(id,category,action,entry,message,created) VALUES(1,'failure','scan',1,'failed','2026-10-01T00:00:00.000Z'),(2,'failure','automatic',999,'failed','2026-10-01T00:00:00.000Z')")
	}); err != nil {
		t.Fatal(err)
	}
	w := httptest.NewRecorder()
	a.retryHistory(w, jsonRequest("POST", "/api/logs/retry", strings.NewReader(`{"ids":[1,2,999],"key":"retry-test-request"}`)))
	var result struct {
		Accepted []int64        `json:"accepted"`
		Errors   []retryProblem `json:"errors"`
	}
	if err = json.Unmarshal(w.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if w.Code != 200 || len(result.Accepted) != 0 || len(result.Errors) != 3 {
		t.Fatal(w.Body.String())
	}
	var n int
	if err = a.db.View(t.Context(), func(tx *sql.Tx) error {
		return tx.QueryRowContext(t.Context(), "SELECT count(*) FROM events WHERE category='failure'").Scan(&n)
	}); err != nil || n != 2 {
		t.Fatal(n, err)
	}
	w = httptest.NewRecorder()
	r := jsonRequest("POST", "/api/logs/retry", strings.NewReader(`{"ids":[2],"key":"retry-test-request"}`))
	r.Header.Set("Content-Type", "application/json")
	a.Handler().ServeHTTP(w, r)
	if w.Code != 401 {
		t.Fatal("unauthenticated retry accepted")
	}
}

func TestRetryHistoryBatchesAndRemovesOnlyAfterSuccess(t *testing.T) {
	root := t.TempDir()
	a, err := New(t.Context(), &config.Config{CacheDir: t.TempDir(), MediaDirs: []string{root}, DataDir: t.TempDir(), Auth: config.AuthConfig{Username: "admin", Password: "test-password-123"}}, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	defer shutdown(t, a)
	installPipelineFixture(t, a, pipelineFixture{model: "test", reply: func(context.Context, string) (string, error) {
		return "new-title", nil
	}})
	for _, name := range []string{"a.mp4", "b.mp4"} {
		if err = os.WriteFile(filepath.Join(root, name), []byte("video"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	if err = a.Library.Refresh(t.Context(), 1); err != nil {
		t.Fatal(err)
	}
	if _, err = storage.WriteValue(t.Context(), a.db, func(tx *sql.Tx) (sql.Result, error) {
		return tx.ExecContext(t.Context(), "INSERT INTO events(category,action,entry,created) SELECT 'failure','automatic',id,'2026-10-01T00:00:00.000Z' FROM entries WHERE kind='file'")
	}); err != nil {
		t.Fatal(err)
	}
	if _, err = storage.WriteValue(t.Context(), a.db, func(tx *sql.Tx) (sql.Result, error) {
		return tx.ExecContext(t.Context(), "INSERT INTO events(category,action,entry,created) SELECT category,action,entry,created FROM events LIMIT 1")
	}); err != nil {
		t.Fatal(err)
	}
	w := httptest.NewRecorder()
	a.retryHistory(w, jsonRequest("POST", "/api/logs/retry", strings.NewReader(`{"ids":[1,2,3],"key":"batch-retry-request"}`)))
	var result struct {
		Accepted []int64        `json:"accepted"`
		Runs     []int64        `json:"runs"`
		Errors   []retryProblem `json:"errors"`
	}
	if err = json.Unmarshal(w.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if len(result.Accepted) != 3 || len(result.Runs) != 1 || len(result.Errors) != 0 {
		t.Fatal(w.Body.String())
	}
	var count int
	if err = a.db.View(t.Context(), func(tx *sql.Tx) error {
		return tx.QueryRowContext(t.Context(), "SELECT count(*) FROM events WHERE category='failure'").Scan(&count)
	}); err != nil || count != 3 {
		t.Fatal(count, err)
	}
	settings := systemsetting.Default()
	settings.StabilitySeconds = 0
	if err = (systemsetting.New(a.db)).Save(t.Context(), settings); err != nil {
		t.Fatal(err)
	}
	a.Jobs.Execute(t.Context(), result.Runs[0])
	if err = a.db.View(t.Context(), func(tx *sql.Tx) error {
		return tx.QueryRowContext(t.Context(), "SELECT count(*) FROM events WHERE category='failure'").Scan(&count)
	}); err != nil || count != 0 {
		t.Fatal(count, err)
	}
	if err = a.db.View(t.Context(), func(tx *sql.Tx) error {
		return tx.QueryRowContext(t.Context(), "SELECT count(*) FROM events WHERE category='success'").Scan(&count)
	}); err != nil || count != 2 {
		t.Fatal(count, err)
	}
}

func TestRetryAllHistoryUsesChosenModelInOneBatchAndDeduplicates(t *testing.T) {
	root := t.TempDir()
	a, err := New(t.Context(), &config.Config{CacheDir: t.TempDir(), MediaDirs: []string{root}, DataDir: t.TempDir(), Auth: config.AuthConfig{Username: "admin", Password: "test-password-123"}}, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	defer shutdown(t, a)
	profile, err := (modelstore.New(a.db)).Get(t.Context(), 1)
	if err != nil {
		t.Fatal(err)
	}
	profile.ServerConfig = config.ServerConfig{Provider: "custom", Protocol: "openai", BaseURL: "http://127.0.0.1:8080/v1", Model: "test", TimeoutMS: 2000, MaxTokens: 128}
	if _, err = (modelstore.New(a.db)).Save(t.Context(), profile); err != nil {
		t.Fatal(err)
	}
	profile.ID = 0
	profile.Title = "重试备用模型"
	profile.Model = "alternative"
	alternative, err := (modelstore.New(a.db)).Save(t.Context(), profile)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = storage.WriteValue(t.Context(), a.db, func(tx *sql.Tx) (sql.Result, error) {
		return tx.ExecContext(t.Context(), "INSERT INTO runs(source,targets,recursive,status,created,request_key,model_config_id) VALUES('manual','[]',0,'failed','2026-10-01T00:00:00.000Z','original-failed-run',1)")
	}); err != nil {
		t.Fatal(err)
	}
	for i := range 205 {
		if err = os.WriteFile(filepath.Join(root, fmt.Sprintf("clip-%03d.mp4", i)), []byte("video"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	if err = a.Library.Refresh(t.Context(), 1); err != nil {
		t.Fatal(err)
	}
	for _, query := range []string{
		"INSERT INTO events(category,action,entry,created) SELECT 'failure','automatic',id,'2026-10-01T00:00:00.000Z' FROM entries WHERE kind='file'",
		"INSERT INTO events(category,action,entry,created) SELECT category,action,entry,created FROM events LIMIT 1",
		"INSERT INTO events(category,action,entry,created) VALUES('failure','manual',0,'2026-10-01T00:00:00.000Z'),('success','automatic',0,'2026-10-01T00:00:00.000Z'),('failure','automatic',99999,'2026-10-01T00:00:00.000Z')",
	} {
		if _, err = storage.WriteValue(t.Context(), a.db, func(tx *sql.Tx) (sql.Result, error) { return tx.ExecContext(t.Context(), query) }); err != nil {
			t.Fatal(err)
		}
	}
	if _, err = storage.WriteValue(t.Context(), a.db, func(tx *sql.Tx) (sql.Result, error) {
		return tx.ExecContext(t.Context(), "UPDATE events SET run=1 WHERE action='automatic' AND category='failure'")
	}); err != nil {
		t.Fatal(err)
	}
	invalid := httptest.NewRecorder()
	a.retryHistory(invalid, jsonRequest("POST", "/api/logs/retry", strings.NewReader(`{"all":true,"model_config_id":99999,"key":"invalid-profile-request"}`)))
	var rejected struct {
		Accepted []int64        `json:"accepted"`
		Runs     []int64        `json:"runs"`
		Errors   []retryProblem `json:"errors"`
	}
	if err = json.Unmarshal(invalid.Body.Bytes(), &rejected); err != nil {
		t.Fatal(err)
	}
	if invalid.Code != 200 || len(rejected.Accepted) != 0 || len(rejected.Runs) != 0 || len(rejected.Errors) == 0 {
		t.Fatal(invalid.Body.String())
	}
	if strings.Contains(invalid.Body.String(), "sql:") || !strings.Contains(invalid.Body.String(), `"code":"model_config_not_found"`) {
		t.Fatal(invalid.Body.String())
	}
	w := httptest.NewRecorder()
	a.retryHistory(w, jsonRequest("POST", "/api/logs/retry", strings.NewReader(`{"all":true,"model_config_id":2,"key":"all-failures-request"}`)))
	var result struct {
		Accepted []int64        `json:"accepted"`
		Runs     []int64        `json:"runs"`
		Errors   []retryProblem `json:"errors"`
		Skipped  int            `json:"skipped"`
	}
	if err = json.Unmarshal(w.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if w.Code != 202 || len(result.Accepted) != 206 || len(result.Runs) != 1 || len(result.Errors) != 1 || result.Skipped != 1 {
		t.Fatal(w.Body.String())
	}
	seen := map[int64]bool{}
	for _, id := range result.Runs {
		run, err := a.Jobs.Get(t.Context(), id)
		if err != nil {
			t.Fatal(err)
		}
		if len(run.Targets) != 205 || run.ModelConfigID != alternative.ID {
			t.Fatal(run)
		}
		for _, target := range run.Targets {
			if seen[target] {
				t.Fatalf("file %d submitted twice", target)
			}
			seen[target] = true
		}
	}
	if len(seen) != 205 {
		t.Fatal(len(seen))
	}
	var count int
	if err = a.db.View(t.Context(), func(tx *sql.Tx) error {
		return tx.QueryRowContext(t.Context(), "SELECT count(*) FROM events WHERE category='failure'").Scan(&count)
	}); err != nil || count != 208 {
		t.Fatal(count, err)
	}
	// Repeating the same request before completion reuses the queued runs.
	repeated := httptest.NewRecorder()
	a.retryHistory(repeated, jsonRequest("POST", "/api/logs/retry", strings.NewReader(`{"all":true,"model_config_id":2,"key":"all-failures-request"}`)))
	repeatedResult := result
	if err = json.Unmarshal(repeated.Body.Bytes(), &repeatedResult); err != nil {
		t.Fatal(err)
	}
	if repeated.Code != 202 || !slices.Equal(repeatedResult.Runs, result.Runs) || !slices.Equal(repeatedResult.Accepted, result.Accepted) || !reflect.DeepEqual(repeatedResult.Errors, result.Errors) || repeatedResult.Skipped != result.Skipped {
		t.Fatal(repeated.Body.String())
	}
	// A selection larger than 200 records also produces one batch.
	if _, err = storage.WriteValue(t.Context(), a.db, func(tx *sql.Tx) (sql.Result, error) {
		return tx.ExecContext(t.Context(), "UPDATE runs SET status='cancelled' WHERE id=?", result.Runs[0])
	}); err != nil {
		t.Fatal(err)
	}
	payload, err := json.Marshal(map[string]any{"ids": result.Accepted, "model_config_id": alternative.ID, "key": "selected-large-retry"})
	if err != nil {
		t.Fatal(err)
	}
	selection := httptest.NewRecorder()
	a.retryHistory(selection, jsonRequest("POST", "/api/logs/retry", strings.NewReader(string(payload))))
	if err = json.Unmarshal(selection.Body.Bytes(), &repeatedResult); err != nil {
		t.Fatal(err)
	}
	if len(repeatedResult.Accepted) != 206 || len(repeatedResult.Runs) != 1 || len(repeatedResult.Errors) != 0 {
		t.Fatal(selection.Body.String())
	}
	run, err := a.Jobs.Get(t.Context(), repeatedResult.Runs[0])
	if err != nil || len(run.Targets) != 205 || run.ModelConfigID != alternative.ID {
		t.Fatal(run, err)
	}
	// A single record can select another configuration, independent of its old run.
	if _, err = storage.WriteValue(t.Context(), a.db, func(tx *sql.Tx) (sql.Result, error) {
		return tx.ExecContext(t.Context(), "UPDATE runs SET status='cancelled' WHERE id=?", run.ID)
	}); err != nil {
		t.Fatal(err)
	}
	single := httptest.NewRecorder()
	a.retryHistory(single, jsonRequest("POST", "/api/logs/retry", strings.NewReader(`{"ids":[1],"model_config_id":1,"key":"single-file-retry"}`)))
	if err = json.Unmarshal(single.Body.Bytes(), &repeatedResult); err != nil {
		t.Fatal(err)
	}
	if len(repeatedResult.Accepted) != 1 || len(repeatedResult.Runs) != 1 || len(repeatedResult.Errors) != 0 {
		t.Fatal(single.Body.String())
	}
	run, err = a.Jobs.Get(t.Context(), repeatedResult.Runs[0])
	if err != nil || len(run.Targets) != 1 || run.ModelConfigID != 1 {
		t.Fatal(run, err)
	}
}

func TestRetryAllHistoryEmptyAndInvalidScope(t *testing.T) {
	a, err := New(t.Context(), &config.Config{CacheDir: t.TempDir(), MediaDirs: []string{t.TempDir()}, DataDir: t.TempDir(), Auth: config.AuthConfig{Username: "admin", Password: "test-password-123"}}, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	defer shutdown(t, a)
	for _, tc := range []struct {
		body string
		code int
	}{
		{`{"all":true,"key":"empty-retry-request"}`, 200},
		{`{"all":true,"ids":[1],"key":"invalid-retry-request"}`, 400},
		{`{"all":true,"key":"short"}`, 400},
		{`{"ids":[],"key":"empty-retry-request"}`, 400},
		{`{"all":true,"model_config_id":-1,"key":"invalid-model-request"}`, 400},
		{`{"category":"success","all":true,"key":"invalid-success-all"}`, 400},
		{`{"category":"invalid","ids":[1],"key":"invalid-category-request"}`, 400},
	} {
		w := httptest.NewRecorder()
		a.retryHistory(w, jsonRequest("POST", "/api/logs/retry", strings.NewReader(tc.body)))
		if w.Code != tc.code {
			t.Fatal(tc.body, w.Code, w.Body.String())
		}
	}
}

func TestRetryHistoryMissingFilesDoNotBlockValidTargets(t *testing.T) {
	for _, all := range []bool{true, false} {
		t.Run(fmt.Sprintf("all=%t", all), func(t *testing.T) {
			root := t.TempDir()
			a, err := New(t.Context(), &config.Config{CacheDir: t.TempDir(), MediaDirs: []string{root}, DataDir: t.TempDir(), Auth: config.AuthConfig{Username: "admin", Password: "test-password-123"}}, slog.New(slog.DiscardHandler))
			if err != nil {
				t.Fatal(err)
			}
			defer shutdown(t, a)
			profile, err := (modelstore.New(a.db)).Get(t.Context(), 1)
			if err != nil {
				t.Fatal(err)
			}
			profile.ServerConfig = config.ServerConfig{Provider: "custom", Protocol: "openai", BaseURL: "http://127.0.0.1:8080/v1", Model: "test", TimeoutMS: 2000, MaxTokens: 128}
			if _, err = (modelstore.New(a.db)).Save(t.Context(), profile); err != nil {
				t.Fatal(err)
			}
			if err = os.Mkdir(filepath.Join(root, "parent"), 0o700); err != nil {
				t.Fatal(err)
			}
			for _, name := range []string{"valid.mp4", "unindexed.mp4", "deleted.mp4", "parent/nested.mp4"} {
				if err = os.WriteFile(filepath.Join(root, name), []byte("video"), 0o600); err != nil {
					t.Fatal(err)
				}
			}
			if err = a.Library.Refresh(t.Context(), 1); err != nil {
				t.Fatal(err)
			}
			var parent int64
			if err = a.db.View(t.Context(), func(tx *sql.Tx) error {
				return tx.QueryRowContext(t.Context(), "SELECT id FROM entries WHERE name='parent'").Scan(&parent)
			}); err != nil {
				t.Fatal(err)
			}
			if err = a.Library.Refresh(t.Context(), parent); err != nil {
				t.Fatal(err)
			}
			for i, name := range []string{"valid.mp4", "unindexed.mp4", "deleted.mp4", "nested.mp4", "valid.mp4"} {
				if _, err = storage.WriteValue(t.Context(), a.db, func(tx *sql.Tx) (sql.Result, error) {
					return tx.ExecContext(t.Context(), "INSERT INTO events(id,category,action,entry,old_path,created) SELECT ?,'failure','automatic',id,name,'2026-10-01T00:00:00.000Z' FROM entries WHERE name=?", i+1, name)
				}); err != nil {
					t.Fatal(err)
				}
			}
			if _, err = storage.WriteValue(t.Context(), a.db, func(tx *sql.Tx) (sql.Result, error) {
				return tx.ExecContext(t.Context(), "INSERT INTO events(id,category,action,entry,created) VALUES(6,'failure','automatic',99999,'2026-10-01T00:00:00.000Z'),(7,'failure','manual',0,'2026-10-01T00:00:00.000Z')")
			}); err != nil {
				t.Fatal(err)
			}
			if _, err = storage.WriteValue(t.Context(), a.db, func(tx *sql.Tx) (sql.Result, error) {
				return tx.ExecContext(t.Context(), "UPDATE entries SET present=0 WHERE name IN ('unindexed.mp4','parent')")
			}); err != nil {
				t.Fatal(err)
			}
			if err = os.Remove(filepath.Join(root, "deleted.mp4")); err != nil {
				t.Fatal(err)
			}
			payload := map[string]any{"model_config_id": 1, "key": "mixed-files-retry"}
			if all {
				payload["all"] = true
			} else {
				payload["ids"] = []int64{1, 2, 3, 4, 5, 6, 7}
			}
			body, err := json.Marshal(payload)
			if err != nil {
				t.Fatal(err)
			}
			w := httptest.NewRecorder()
			a.retryHistory(w, jsonRequest("POST", "/api/logs/retry", strings.NewReader(string(body))))
			var result struct {
				Accepted []int64        `json:"accepted"`
				Runs     []int64        `json:"runs"`
				Errors   []retryProblem `json:"errors"`
				Skipped  int            `json:"skipped"`
			}
			if err = json.Unmarshal(w.Body.Bytes(), &result); err != nil {
				t.Fatal(err)
			}
			if w.Code != 202 || len(result.Accepted) != 2 || !slices.Contains(result.Accepted, 1) || !slices.Contains(result.Accepted, 5) || len(result.Runs) != 1 {
				t.Fatal(w.Body.String())
			}
			wantErrors, wantSkipped := 5, 0
			if all {
				wantErrors, wantSkipped = 4, 1
			}
			if len(result.Errors) != wantErrors || result.Skipped != wantSkipped || strings.Contains(w.Body.String(), "sql:") || strings.Contains(w.Body.String(), "no such file") {
				t.Fatal(w.Body.String())
			}
			if !strings.Contains(w.Body.String(), `"code":"entry_not_indexed"`) || !strings.Contains(w.Body.String(), `"code":"entry_missing"`) {
				t.Fatal(w.Body.String())
			}
			run, err := a.Jobs.Get(t.Context(), result.Runs[0])
			if err != nil || len(run.Targets) != 1 {
				t.Fatal(run, err)
			}
			var count int
			if err = a.db.View(t.Context(), func(tx *sql.Tx) error {
				return tx.QueryRowContext(t.Context(), "SELECT count(*) FROM events WHERE category='failure'").Scan(&count)
			}); err != nil || count != 7 {
				t.Fatal(count, err)
			}
		})
	}
}

func setupSuccessfulHistoryRetry(t *testing.T, reply func(context.Context, string) (string, error)) (*App, int64, int64, int64) {
	t.Helper()
	root := t.TempDir()
	a, err := New(t.Context(), &config.Config{CacheDir: t.TempDir(), MediaDirs: []string{root}, DataDir: t.TempDir(), Auth: config.AuthConfig{Username: "admin", Password: "test-password-123"}}, slog.New(slog.DiscardHandler))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { shutdown(t, a) })
	installPipelineFixture(t, a, pipelineFixture{model: "retry-model", reply: reply})
	settings := systemsetting.Default()
	settings.StabilitySeconds, settings.RetryEnabled = 0, false
	if err := (systemsetting.New(a.db)).Save(t.Context(), settings); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(root, "original.mp4")
	if err := os.WriteFile(path, []byte("video"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := a.Library.Refresh(t.Context(), 1); err != nil {
		t.Fatal(err)
	}
	var entry int64
	if err := a.db.View(t.Context(), func(tx *sql.Tx) error {
		return tx.QueryRowContext(t.Context(), "SELECT id FROM entries WHERE name='original.mp4'").Scan(&entry)
	}); err != nil {
		t.Fatal(err)
	}
	snap, err := domain.StatSnapshot(path)
	if err != nil {
		t.Fatal(err)
	}
	op, err := a.Library.AutoCommit(t.Context(), library.AutoCommitOptions{ID: entry, Snap: snap, Title: "first-title", Key: "initial-auto-name", Run: 0})
	if err != nil {
		t.Fatal(err)
	}
	var event int64
	if err := a.db.View(t.Context(), func(tx *sql.Tx) error {
		return tx.QueryRowContext(t.Context(), "SELECT id FROM events WHERE operation=?", op.ID).Scan(&event)
	}); err != nil {
		t.Fatal(err)
	}
	return a, entry, event, op.ID
}

func TestRetrySuccessHistoryPreservesProtection(t *testing.T) {
	for _, outcome := range []string{"success", "failure", "cancel", "marked-during-inference"} {
		t.Run(outcome, func(t *testing.T) {
			ctx, cancel := context.WithCancel(t.Context())
			defer cancel()
			var calls atomic.Int64
			var a *App
			reply := func(_ context.Context, model string) (string, error) {
				calls.Add(1)
				if model != "retry-model" {
					t.Errorf("wrong retry model: %s", model)
				}
				switch outcome {
				case "failure":
					return "", errors.New("invalid title")
				case "cancel":
					cancel()
					return "", ctx.Err()
				case "marked-during-inference":
					// Simulate protection changing after the initial worker check.
					if _, err := storage.WriteValue(t.Context(), a.db, func(tx *sql.Tx) (sql.Result, error) {
						return tx.ExecContext(t.Context(), "UPDATE marks SET source='marked',operation=NULL")
					}); err != nil {
						t.Error(err)
					}
				}
				return "second-title", nil
			}
			app, entry, event, operation := setupSuccessfulHistoryRetry(t, reply)
			a = app
			body := fmt.Sprintf(`{"category":"success","ids":[%d,%d],"model_config_id":1,"key":"success-history-retry"}`, event, event)
			w := httptest.NewRecorder()
			a.retryHistory(w, jsonRequest("POST", "/api/logs/retry", strings.NewReader(body)))
			var result struct {
				Accepted []int64        `json:"accepted"`
				Runs     []int64        `json:"runs"`
				Errors   []retryProblem `json:"errors"`
			}
			if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil || len(result.Runs) != 1 || len(result.Accepted) != 2 || len(result.Errors) != 0 {
				t.Fatal(w.Body.String(), err)
			}
			// Submitting a retry never removes the mark, and repeating it while
			// queued reuses the batch rather than granting a second permission.
			e, err := a.Library.Get(t.Context(), entry)
			if err != nil || e.Processed != "automatic" || e.RestoreID != operation {
				t.Fatal(e, err)
			}
			repeated := httptest.NewRecorder()
			a.retryHistory(repeated, jsonRequest("POST", "/api/logs/retry", strings.NewReader(body)))
			var repeat struct {
				Runs []int64 `json:"runs"`
			}
			if err := json.Unmarshal(repeated.Body.Bytes(), &repeat); err != nil || !slices.Equal(repeat.Runs, result.Runs) {
				t.Fatal(repeated.Body.String(), err)
			}
			var frozen string
			if err := a.db.View(t.Context(), func(tx *sql.Tx) error {
				return tx.QueryRowContext(t.Context(), "SELECT retry_snapshot FROM runs WHERE id=?", result.Runs[0]).Scan(&frozen)
			}); err != nil {
				t.Fatal(err)
			}
			var policy struct{ RetryOperations map[int64]int64 }
			if err := json.Unmarshal([]byte(frozen), &policy); err != nil || policy.RetryOperations[entry] != operation {
				t.Fatal(frozen, err)
			}
			a.Jobs.Execute(ctx, result.Runs[0])
			run, err := a.Jobs.Get(t.Context(), result.Runs[0])
			if err != nil || calls.Load() != 1 || (run.Done == 1) != (outcome == "success") {
				t.Fatal(run, calls.Load(), err)
			}
			e, err = a.Library.Get(t.Context(), entry)
			if err != nil || e.Processed == "" {
				t.Fatal("protection was removed", e, err)
			}
			if outcome == "success" {
				if e.Name != "second-title.mp4" || e.RestoreID == operation || e.Processed != "automatic" {
					t.Fatal(e)
				}
				if err := a.Library.CheckAutomaticRetry(t.Context(), entry, operation); err == nil {
					t.Fatal("superseded record can still authorize a retry")
				}
			} else if e.Name != "first-title.mp4" || e.RestoreID != operation {
				t.Fatal("unsuccessful retry changed the file", e)
			}
			var originals int
			if err := a.db.View(t.Context(), func(tx *sql.Tx) error {
				return tx.QueryRowContext(t.Context(), "SELECT count(*) FROM events WHERE id=?", event).Scan(&originals)
			}); err != nil || originals != 1 {
				t.Fatal("original success record was removed", originals, err)
			}
			ordinary, err := a.Jobs.Create(t.Context(), job.Request{Targets: []int64{entry}, ModelConfigID: 1, Key: "ordinary-after-retry"}, "manual", 0)
			if err != nil {
				t.Fatal(err)
			}
			a.Jobs.Execute(t.Context(), ordinary)
			run, err = a.Jobs.Get(t.Context(), ordinary)
			if err != nil || run.Skipped != 1 || calls.Load() != 1 {
				t.Fatal("ordinary batch bypassed protection", run, calls.Load(), err)
			}
		})
	}
}

func TestRetrySuccessHistoryRejectsStaleAndProtectedRecords(t *testing.T) {
	for _, change := range []string{"marked", "manual", "restored", "content-changed"} {
		t.Run(change, func(t *testing.T) {
			a, entry, event, operation := setupSuccessfulHistoryRetry(t, nil)
			e, err := a.Library.Get(t.Context(), entry)
			if err != nil {
				t.Fatal(err)
			}
			switch change {
			case "marked":
				if result := a.Library.SetProcessed(t.Context(), []int64{entry}, false); result.Failed > 0 {
					t.Fatal(result)
				}
				if result := a.Library.SetProcessed(t.Context(), []int64{entry}, true); result.Failed > 0 {
					t.Fatal(result)
				}
			case "manual":
				if _, err := a.Library.Rename(t.Context(), library.RenameRequest{ID: entry, Version: e.Version, Name: "manual-title.mp4", Key: "manual-after-success"}); err != nil {
					t.Fatal(err)
				}
			case "restored":
				if _, err := a.Library.Restore(t.Context(), operation, "restore-before-retry"); err != nil {
					t.Fatal(err)
				}
			case "content-changed":
				if err := os.WriteFile(filepath.Join(a.Library.MediaRoots()[0].Path, e.Name), []byte("changed video content"), 0o600); err != nil {
					t.Fatal(err)
				}
				if err := a.Library.Refresh(t.Context(), 1); err != nil {
					t.Fatal(err)
				}
			}
			w := httptest.NewRecorder()
			body := fmt.Sprintf(`{"category":"success","ids":[%d],"key":"protected-success-retry"}`, event)
			a.retryHistory(w, jsonRequest("POST", "/api/logs/retry", strings.NewReader(body)))
			var result struct {
				Runs   []int64        `json:"runs"`
				Errors []retryProblem `json:"errors"`
			}
			if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil || len(result.Runs) != 0 || len(result.Errors) != 1 {
				t.Fatal(w.Body.String(), err)
			}
		})
	}
}

func TestRetrySuccessPermissionCannotApplyToGenericRuns(t *testing.T) {
	for _, field := range []string{"RetryOperations", "retry_operations"} {
		w := httptest.NewRecorder()
		body := fmt.Sprintf(`{"targets":[1],"key":"generic-run-request","%s":{"1":1}}`, field)
		var input job.Request
		if decode(w, jsonRequest("POST", "/api/runs", strings.NewReader(body)), &input) || w.Code != 400 {
			t.Fatal("generic run JSON accepted retry permission", w.Code, input)
		}
	}
	a, entry, _, operation := setupSuccessfulHistoryRetry(t, nil)
	for _, tc := range []struct {
		target    int64
		recursive bool
		source    string
		plan      int64
	}{
		{entry, true, "manual", 0},
		{entry, false, "scheduled", 0},
		{entry, false, "manual", 1},
		{1, false, "manual", 0},
	} {
		_, err := a.Jobs.Create(t.Context(), job.Request{Targets: []int64{tc.target}, Recursive: tc.recursive, Key: "restricted-retry-scope", RetryOperations: map[int64]int64{tc.target: operation}}, tc.source, tc.plan)
		if err == nil {
			t.Fatalf("retry permission escaped selected-file scope: %+v", tc)
		}
	}
}

func TestRetryHistorySavedRename(t *testing.T) {
	for _, mode := range []string{"saved", "mixed", "changed", "occupied", "missing", "target_check", "rename_only"} {
		t.Run(mode, func(t *testing.T) {
			ctx, root := t.Context(), t.TempDir()
			a, err := New(ctx, &config.Config{CacheDir: t.TempDir(), MediaDirs: []string{root}, DataDir: t.TempDir(), Auth: config.AuthConfig{Username: "admin", Password: "test-password-123"}}, slog.New(slog.DiscardHandler))
			if err != nil {
				t.Fatal(err)
			}
			defer shutdown(t, a)
			settings := systemsetting.Default()
			settings.StabilitySeconds = 0
			if err := systemsetting.New(a.db).Save(ctx, settings); err != nil {
				t.Fatal(err)
			}
			var calls atomic.Int32
			if mode == "mixed" {
				installPipelineFixture(t, a, pipelineFixture{model: "fixture", reply: func(context.Context, string) (string, error) { calls.Add(1); return "fresh", nil }})
			} else {
				t.Setenv("PATH", t.TempDir())
			}
			write := func(name, data string) {
				t.Helper()
				if err := os.WriteFile(filepath.Join(root, name), []byte(data), 0o600); err != nil {
					t.Fatal(err)
				}
			}
			write("source.mp4", "source")
			if mode == "mixed" || mode == "rename_only" {
				write("second.mp4", "second")
			}
			if err := a.Library.Refresh(ctx, 1); err != nil {
				t.Fatal(err)
			}
			// Failed automatic events have no operation ID. The journal is keyed by run and item.
			if err := a.db.Write(ctx, func(tx *sql.Tx) error {
				_, err := tx.ExecContext(ctx, `INSERT INTO runs(id,source,targets,recursive,status,created,request_key) VALUES(1,'manual','[]',0,'failed','2027-01-02T10:05:42.936Z','first-attempt');
				INSERT INTO run_items(id,run,entry,identity,size,mtime_ns,status,original_path) SELECT 1,1,id,identity,size,mtime_ns,'failed',name FROM entries WHERE name='source.mp4';
				INSERT INTO operations(entry,parent,old_name,new_name,identity,size,mtime_ns,kind,source,status,request_key,created,run)
				SELECT id,parent,name,'saved (2).mp4',identity,size,mtime_ns,kind,'automatic','failed','run:1:item:1:0','2027-01-02T10:05:42.936Z',1 FROM entries WHERE name='source.mp4';
				INSERT INTO events(category,action,entry,run,old_path,message,created) SELECT 'failure','automatic',id,1,name,'{"code":"rename_failed","details":{"detail":"device or resource busy"}}','2027-01-02T10:05:42.936Z' FROM entries WHERE name='source.mp4';
				INSERT INTO events(category,action,entry,run,old_path,message,created) SELECT 'failure','automatic',id,1,name,'{"code":"api_timeout"}','2027-01-02T10:05:42.936Z' FROM entries WHERE name='second.mp4';`)
				if err != nil {
					return err
				}
				if mode == "missing" || mode == "target_check" {
					_, err = tx.ExecContext(ctx, "DELETE FROM operations")
					if err == nil && mode == "target_check" {
						_, err = tx.ExecContext(ctx, `UPDATE events SET message='{"code":"rename_failed","details":{"to":"/fixture/saved (2).mp4","detail":"lstat /fixture/saved (2).mp4: input/output error"}}'`)
					}
				}
				return err
			}); err != nil {
				t.Fatal(err)
			}
			if mode != "missing" {
				logs := httptest.NewRecorder()
				a.logs(logs, httptest.NewRequest("GET", "/api/logs?category=failure", nil))
				if !strings.Contains(logs.Body.String(), `"attempted_name":"saved (2).mp4"`) || !strings.Contains(logs.Body.String(), `"retry_mode":"rename"`) {
					t.Fatal(logs.Body.String())
				}
			}
			scope := httptest.NewRecorder()
			a.retryScope(scope, httptest.NewRequest("GET", "/api/logs/retry-scope", nil))
			var preview struct {
				RenameOnly bool `json:"rename_only"`
			}
			if err := json.Unmarshal(scope.Body.Bytes(), &preview); err != nil || preview.RenameOnly != (mode != "mixed" && mode != "rename_only") {
				t.Fatal(scope.Body.String(), err)
			}
			if mode == "occupied" {
				write("saved (2).mp4", "existing")
			}
			request := `{"ids":[1],"key":"saved-rename-retry"}`
			if mode == "rename_only" {
				request = `{"all":true,"rename_only":true,"key":"no-model-retry"}`
			}
			if mode == "mixed" {
				request = `{"all":true,"key":"mixed-retry-request","model_config_id":1}`
			}
			w := httptest.NewRecorder()
			a.retryHistory(w, jsonRequest("POST", "/api/logs/retry", strings.NewReader(request)))
			var result struct {
				Runs   []int64        `json:"runs"`
				Errors []retryProblem `json:"errors"`
			}
			if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
				t.Fatal(err)
			}
			if mode == "missing" {
				if len(result.Runs) != 0 || len(result.Errors) != 1 || result.Errors[0].Error.Code != "retry_name_unavailable" {
					t.Fatal(w.Body.String())
				}
				return
			}
			if mode == "rename_only" && (len(result.Errors) != 1 || result.Errors[0].Error.Code != "retry_name_unavailable") {
				t.Fatal(w.Body.String())
			}
			if len(result.Runs) != 1 {
				t.Fatal(w.Body.String())
			}
			if mode == "changed" {
				write("source.mp4", "replacement")
				if err := a.Library.Refresh(ctx, 1); err != nil {
					t.Fatal(err)
				}
			}
			a.Jobs.Execute(ctx, result.Runs[0])
			run, err := a.Jobs.Get(ctx, result.Runs[0])
			if err != nil {
				t.Fatal(err)
			}
			if mode == "changed" || mode == "occupied" {
				if run.Done != 0 || run.Failed+run.Skipped != 1 {
					t.Fatalf("unexpected run: %+v", run)
				}
				if _, err := os.Stat(filepath.Join(root, "source.mp4")); err != nil {
					t.Fatal(err)
				}
				if mode == "occupied" {
					if got, err := os.ReadFile(filepath.Join(root, "saved (2).mp4")); err != nil || string(got) != "existing" {
						t.Fatal(string(got), err)
					}
					if err := os.Rename(filepath.Join(root, "saved (2).mp4"), filepath.Join(root, "moved.mp4")); err != nil {
						t.Fatal(err)
					}
					again := httptest.NewRecorder()
					a.retryHistory(again, jsonRequest("POST", "/api/logs/retry", strings.NewReader(`{"ids":[2],"rename_only":true,"key":"retry-after-conflict"}`)))
					result.Runs = nil
					if err := json.Unmarshal(again.Body.Bytes(), &result); err != nil || len(result.Runs) != 1 {
						t.Fatal(again.Body.String(), err)
					}
					a.Jobs.Execute(ctx, result.Runs[0])
					run, err = a.Jobs.Get(ctx, result.Runs[0])
					if err != nil {
						t.Fatal(err)
					}
				} else {
					return
				}
			}
			if got, err := os.ReadFile(filepath.Join(root, "saved (2).mp4")); err != nil || string(got) != "source" {
				t.Fatalf("got %q, %v, run=%+v", got, err, run)
			}
			logs := httptest.NewRecorder()
			a.logs(logs, httptest.NewRequest("GET", "/api/logs?category=success&q=source.mp4", nil))
			var page struct {
				Items []struct {
					Reused     bool   `json:"reused_name"`
					Model      string `json:"model"`
					Tokens     int    `json:"tokens"`
					CanRestore bool   `json:"can_restore"`
				} `json:"items"`
			}
			if err := json.Unmarshal(logs.Body.Bytes(), &page); err != nil || len(page.Items) != 1 {
				t.Fatal(logs.Body.String(), err)
			}
			if item := page.Items[0]; !item.Reused || item.Model != "" || item.Tokens != 0 || !item.CanRestore {
				t.Fatalf("got %+v, want restorable rename with no model usage", item)
			}
			if mode == "mixed" {
				if calls.Load() != 1 || run.Done != 2 {
					t.Fatalf("got %d calls, %d done, want 1 and 2", calls.Load(), run.Done)
				}
			} else if run.ModelConfigID != 0 || run.TokenRecords != 0 || run.Done != 1 {
				t.Fatalf("unexpected run: %+v", run)
			}
		})
	}
}
