package library

import (
	"database/sql"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"testing"

	"video-rename/internal/domain"
	"video-rename/internal/storage"
)

func BenchmarkNumberingPreview(b *testing.B) {
	for _, files := range []int{200, 2000} {
		b.Run(fmt.Sprintf("files=%d", files), func(b *testing.B) {
			base := b.TempDir()
			root := filepath.Join(base, "media")
			if err := os.Mkdir(root, 0o700); err != nil {
				b.Fatal(err)
			}
			for i := range files {
				if err := os.WriteFile(filepath.Join(root, fmt.Sprintf("IMG_%05d.JPG", i)), []byte("img"), 0o600); err != nil {
					b.Fatal(err)
				}
			}
			db, err := storage.Open(b.Context(), filepath.Join(base, "state", "library.sqlite"))
			if err != nil {
				b.Fatal(err)
			}
			b.Cleanup(func() {
				if err := db.Close(); err != nil {
					b.Error(err)
				}
			})
			l, err := New(b.Context(), db, []string{root}, slog.New(slog.DiscardHandler))
			if err != nil {
				b.Fatal(err)
			}
			b.Cleanup(l.Close)
			if err := l.Refresh(b.Context(), 1); err != nil {
				b.Fatal(err)
			}
			settings := domain.DefaultNumberingSettings()
			settings.Image.Compact = true
			b.ReportAllocs()
			for b.Loop() {
				batch, err := l.PreviewNumbering(b.Context(), NumberingRequest{Parent: 1, Media: "image", Sort: "name_asc", Settings: settings})
				if err != nil || batch.Total != files || batch.Changed != files {
					b.Fatalf("preview: %+v %v", batch, err)
				}
			}
		})
	}
}

func BenchmarkNumberingApply(b *testing.B) {
	for _, files := range []int{100, 500} {
		b.Run(fmt.Sprintf("files=%d", files), func(b *testing.B) {
			base := b.TempDir()
			root := filepath.Join(base, "media")
			if err := os.Mkdir(root, 0o700); err != nil {
				b.Fatal(err)
			}
			for i := range files {
				if err := os.WriteFile(filepath.Join(root, fmt.Sprintf("photo_%05d.JPG", i)), []byte("img"), 0o600); err != nil {
					b.Fatal(err)
				}
			}
			db, err := storage.Open(b.Context(), filepath.Join(base, "state", "library.sqlite"))
			if err != nil {
				b.Fatal(err)
			}
			b.Cleanup(func() {
				if err := db.Close(); err != nil {
					b.Error(err)
				}
			})
			l, err := New(b.Context(), db, []string{root}, slog.New(slog.DiscardHandler))
			if err != nil {
				b.Fatal(err)
			}
			b.Cleanup(l.Close)
			if err := l.Refresh(b.Context(), 1); err != nil {
				b.Fatal(err)
			}
			settings := domain.DefaultNumberingSettings()
			settings.Image.Compact = true
			b.ReportAllocs()
			for b.Loop() {
				b.StopTimer()
				preview, err := l.PreviewNumbering(b.Context(), NumberingRequest{Parent: 1, Media: "image", Sort: "name_asc", Settings: settings})
				if err != nil {
					b.Fatal(err)
				}
				b.StartTimer()
				applied, err := l.ApplyNumbering(b.Context(), preview.ID, nil)
				if err != nil || applied.Status != "committed" {
					b.Fatalf("apply: %+v %v", applied, err)
				}
				b.StopTimer()
				undo, err := l.PreviewNumberingRestore(b.Context(), preview.ID)
				if err != nil {
					b.Fatal(err)
				}
				if _, err := l.ApplyNumbering(b.Context(), undo.ID, nil); err != nil {
					b.Fatal(err)
				}
				b.StartTimer()
			}
		})
	}
}

func BenchmarkRestoreBatch(b *testing.B) {
	const files = 200
	base := b.TempDir()
	root := filepath.Join(base, "media")
	if err := os.Mkdir(root, 0o700); err != nil {
		b.Fatal(err)
	}
	for i := range files {
		if err := os.WriteFile(filepath.Join(root, fmt.Sprintf("clip-%04d.mp4", i)), []byte("video"), 0o600); err != nil {
			b.Fatal(err)
		}
	}
	db, err := storage.Open(b.Context(), filepath.Join(base, "state", "library.sqlite"))
	if err != nil {
		b.Fatal(err)
	}
	b.Cleanup(func() {
		if err := db.Close(); err != nil {
			b.Error(err)
		}
	})
	l, err := New(b.Context(), db, []string{root}, slog.New(slog.DiscardHandler))
	if err != nil {
		b.Fatal(err)
	}
	b.Cleanup(l.Close)
	if err := l.Refresh(b.Context(), 1); err != nil {
		b.Fatal(err)
	}
	var ids []int64
	if err := db.View(b.Context(), func(tx *sql.Tx) error {
		rows, err := tx.QueryContext(b.Context(), "SELECT id FROM entries WHERE parent=1 AND present=1 ORDER BY id")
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
		b.Fatal(err)
	}
	var runID int64
	b.ReportAllocs()
	for b.Loop() {
		b.StopTimer()
		runID++
		if err := db.Write(b.Context(), func(tx *sql.Tx) error {
			_, err := tx.ExecContext(b.Context(), "INSERT INTO runs(id,source,targets,recursive,status,created,request_key) VALUES(?,'manual','[1]',1,'completed','2026-10-28T00:00:00.000Z',?)", runID, fmt.Sprintf("bench-run-%d", runID))
			return err
		}); err != nil {
			b.Fatal(err)
		}
		for idx, id := range ids {
			e, err := l.Get(b.Context(), id)
			if err != nil {
				b.Fatal(err)
			}
			snap, err := domain.StatSnapshot(filepath.Join(root, e.Name))
			if err != nil {
				b.Fatal(err)
			}
			if _, err := l.AutoCommit(b.Context(), AutoCommitOptions{ID: id, Snap: snap, Title: fmt.Sprintf("renamed-%04d", idx), Key: fmt.Sprintf("bench-auto-%d-%d", runID, idx), Run: runID}); err != nil {
				b.Fatal(err)
			}
		}
		b.StartTimer()
		res, err := l.RestoreBatch(b.Context(), runID)
		if err != nil || res.Restored != files || res.Failed != 0 {
			b.Fatalf("restore batch: %+v %v", res, err)
		}
	}
}
