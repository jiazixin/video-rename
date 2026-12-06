package library

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sync"
	"testing"

	"video-rename/internal/domain"
	"video-rename/internal/storage"
)

func TestBatchRestorePartialConflictAndSkip(t *testing.T) {
	const count = 24
	l, root, _ := fixture(t)
	ctx := t.Context()

	for i := range count {
		name := fmt.Sprintf("clip-%03d.mp4", i)
		if err := os.WriteFile(filepath.Join(root, name), fmt.Appendf(nil, "video-%03d", i), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	refresh(t, l, 1)

	runID := int64(42)
	if err := l.db.Write(ctx, func(tx *sql.Tx) error {
		_, err := tx.ExecContext(ctx, "INSERT INTO runs(id,source,targets,recursive,status,created,request_key) VALUES(?,'manual','[1]',1,'completed','2026-10-28T00:00:00.000Z','test-batch-restore-42')", runID)
		return err
	}); err != nil {
		t.Fatal(err)
	}

	var ids []int64
	if err := l.db.View(ctx, func(tx *sql.Tx) error {
		rows, err := tx.QueryContext(ctx, "SELECT id FROM entries WHERE parent=1 AND present=1 ORDER BY id")
		if err != nil {
			return err
		}
		ids, err = storage.CollectRows(rows, func(rows *sql.Rows) (int64, error) {
			var id int64
			err := rows.Scan(&id)
			return id, err
		})
		return err
	}); err != nil {
		t.Fatal(err)
	}
	ops := make([]Operation, 0, len(ids))
	for i, id := range ids {
		p, err := l.Path(ctx, id)
		if err != nil {
			t.Fatal(err)
		}
		snap, err := domain.StatSnapshot(p)
		if err != nil {
			t.Fatal(err)
		}
		op, err := l.AutoCommit(ctx, AutoCommitOptions{
			ID:    id,
			Snap:  snap,
			Title: fmt.Sprintf("Renamed Title %03d", i),
			Key:   fmt.Sprintf("auto-restore-safety-%d", i),
			Run:   runID,
		})
		if err != nil {
			t.Fatal(err)
		}
		ops = append(ops, op)
	}

	// 1) Block ops[0] by placing a new file at its original name.
	if err := os.WriteFile(filepath.Join(root, ops[0].Old), []byte("blocker"), 0o600); err != nil {
		t.Fatal(err)
	}
	// 2) Modify ops[1] on disk so its size/mtime no longer match the operation.
	if err := os.WriteFile(filepath.Join(root, ops[1].New), []byte("modified-content-longer"), 0o600); err != nil {
		t.Fatal(err)
	}
	// 3) Restore ops[2] beforehand so RestoreBatch must count it as Skipped.
	if _, err := l.Restore(ctx, ops[2].ID, "pre-restore-single"); err != nil {
		t.Fatal(err)
	}

	res, err := l.RestoreBatch(ctx, runID)
	if err != nil {
		t.Fatal(err)
	}
	wantRestored := count - 3
	if res.Restored != wantRestored || res.Skipped != 1 || res.Failed != 2 || len(res.Errors) != 2 {
		t.Fatalf("unexpected RestoreBatch result: %+v", res)
	}

	// Verify blocker is untouched and blocked file stays at its renamed path.
	blockerData, err := os.ReadFile(filepath.Join(root, ops[0].Old))
	if err != nil || string(blockerData) != "blocker" {
		t.Fatalf("blocker altered: %q %v", blockerData, err)
	}
	if _, err := os.Stat(filepath.Join(root, ops[0].New)); err != nil {
		t.Fatalf("blocked file disappeared: %v", err)
	}
	// Verify modified file stayed at its renamed path.
	if _, err := os.Stat(filepath.Join(root, ops[1].New)); err != nil {
		t.Fatalf("modified file disappeared: %v", err)
	}
	// Verify all other files are back at their original names with marks cleared.
	for i := 3; i < count; i++ {
		if _, err := os.Stat(filepath.Join(root, ops[i].Old)); err != nil {
			t.Fatalf("restored file %s missing: %v", ops[i].Old, err)
		}
		e, err := l.Get(ctx, ops[i].Entry)
		if err != nil {
			t.Fatal(err)
		}
		if e.Name != ops[i].Old || e.Processed != "" {
			t.Fatalf("entry %d state not restored: %+v", i, e)
		}
	}

	// Re-running RestoreBatch skips everything already restored.
	res2, err := l.RestoreBatch(ctx, runID)
	if err != nil {
		t.Fatal(err)
	}
	if res2.Restored != 0 || res2.Skipped != count-2 || res2.Failed != 2 {
		t.Fatalf("second RestoreBatch result: %+v", res2)
	}
}

func TestNumberingApplyLargeBatchCancelRollsBackCleanly(t *testing.T) {
	const count = 48
	l, root, _ := fixture(t)
	ctx := t.Context()

	for i := range count {
		name := fmt.Sprintf("img-%03d.jpg", i)
		if err := os.WriteFile(filepath.Join(root, name), fmt.Appendf(nil, "jpg-%03d", i), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	refresh(t, l, 1)

	batch, err := l.PreviewNumbering(ctx, NumberingRequest{
		Parent:   1,
		Media:    "image",
		Sort:     "name_asc",
		Settings: domain.DefaultNumberingSettings(),
	})
	if err != nil {
		t.Fatal(err)
	}
	if batch.Changed != count {
		t.Fatalf("expected %d changed items, got %d", count, batch.Changed)
	}

	applyCtx, cancel := context.WithCancel(ctx)
	defer cancel()
	got, err := l.ApplyNumbering(applyCtx, batch.ID, func(done, _ int) {
		if done >= 10 {
			cancel()
		}
	})
	if err == nil || got.Status != "rolled_back" {
		t.Fatalf("expected rolled_back on mid-phase cancel, got status=%s err=%v", got.Status, err)
	}

	// Verify every original file exists with intact content and no temp file remains.
	for i, item := range batch.Items {
		data, err := os.ReadFile(filepath.Join(root, item.Old))
		if err != nil {
			t.Fatalf("original file %s missing after rollback: %v", item.Old, err)
		}
		want := fmt.Sprintf("jpg-%03d", i)
		if string(data) != want {
			t.Fatalf("file %s content mismatch: got %q want %q", item.Old, data, want)
		}
		if _, err := os.Stat(filepath.Join(root, item.Temp)); !errors.Is(err, fs.ErrNotExist) {
			t.Fatalf("temp file %s still exists after rollback: %v", item.Temp, err)
		}
	}
}

func TestDirectoryScannerConcurrentScanSafety(t *testing.T) {
	const dirs = 16
	const filesPerDir = 30
	l, root, _ := fixture(t)
	ctx := t.Context()

	for d := range dirs {
		dirPath := filepath.Join(root, fmt.Sprintf("sub-%02d", d))
		if err := os.MkdirAll(dirPath, 0o700); err != nil {
			t.Fatal(err)
		}
		for f := range filesPerDir {
			if err := os.WriteFile(filepath.Join(dirPath, fmt.Sprintf("v-%02d.mp4", f)), []byte("video"), 0o600); err != nil {
				t.Fatal(err)
			}
		}
	}

	scanner, err := l.NewDirectoryScanner(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() {
		if err := scanner.Close(); err != nil {
			t.Error(err)
		}
	}()

	rootRes, err := scanner.ScanDirectory(ctx, 1)
	if err != nil {
		t.Fatal(err)
	}
	if len(rootRes.Directories) != dirs {
		t.Fatalf("expected %d subdirectories, got %d", dirs, len(rootRes.Directories))
	}

	// Scan all subdirectories concurrently through the shared scanner.
	var (
		wg      sync.WaitGroup
		mu      sync.Mutex
		totalF  int64
		scanErr error
	)
	for _, dirID := range rootRes.Directories {
		wg.Go(func() {
			res, err := scanner.ScanDirectory(ctx, dirID)
			mu.Lock()
			defer mu.Unlock()
			if err != nil && scanErr == nil {
				scanErr = err
			}
			totalF += res.Files
		})
	}
	wg.Wait()
	if scanErr != nil {
		t.Fatal(scanErr)
	}
	if totalF != dirs*filesPerDir {
		t.Fatalf("expected %d files scanned, got %d", dirs*filesPerDir, totalF)
	}

	// Re-scan concurrently; all unchanged directories must report zero churn.
	var changed int64
	for _, dirID := range rootRes.Directories {
		wg.Go(func() {
			res, err := scanner.ScanDirectory(ctx, dirID)
			mu.Lock()
			defer mu.Unlock()
			if err != nil && scanErr == nil {
				scanErr = err
			}
			changed += res.Added + res.Changed + res.Removed
		})
	}
	wg.Wait()
	if scanErr != nil {
		t.Fatal(scanErr)
	}
	if changed != 0 {
		t.Fatalf("expected 0 changes on rescan, got %d", changed)
	}
}
