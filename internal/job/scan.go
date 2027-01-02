package job

import (
	"context"
	"database/sql"
	"strings"
	"time"

	"video-rename/internal/discovery"
	"video-rename/internal/library"
)

const queueInsertChunkSize = 100

// queueFiles commits one bounded page of candidates and its counters together.
// Path display queries finish before acquiring the single writer connection.
func (m *Manager) queueFiles(ctx context.Context, batch Run, entries []library.Entry) error {
	type candidate struct {
		entry    library.Entry
		path     string
		status   string
		message  string
		finished int64
	}
	files := make([]candidate, 0, len(entries))
	parents := make(map[int64]string, 4)
	nowMS := time.Now().UnixMilli()
	for _, e := range entries {
		if e.Kind != "file" || !discovery.IsVideoExtension(e.Name) {
			continue
		}
		prefix, ok := parents[e.Parent]
		if !ok {
			if path := m.Library.DisplayPath(ctx, e.Parent); path != library.RootDisplayPath {
				prefix = path + " / "
			}
			parents[e.Parent] = prefix
		}
		status, message := "queued", ""
		var finished int64
		if saved, ok := batch.retry.SavedRenames[e.ID]; ok && saved.Original != e.Name {
			status, message, finished = "skipped", recordSkipUnstable, nowMS
		} else if e.Processed != "" && batch.Task != "extract" && batch.retry.RetryOperations[e.ID] == 0 {
			status, message, finished = "skipped", recordSkipProcessed, nowMS
		}
		files = append(files, candidate{entry: e, path: prefix + e.Name, status: status, message: message, finished: finished})
	}
	if len(files) == 0 {
		return ctx.Err()
	}
	return m.db.Write(ctx, func(tx *sql.Tx) error {
		var discovered, skipped int64
		// Insert queued and skipped candidates in multi-row chunks so RowsAffected
		// accurately counts each group without a per-row SQLite VM crossing.
		insertGroup := func(group []candidate) (int64, error) {
			var total int64
			for start := 0; start < len(group); start += queueInsertChunkSize {
				end := min(start+queueInsertChunkSize, len(group))
				chunk := group[start:end]
				var b strings.Builder
				b.Grow(128 + len(chunk)*20)
				b.WriteString("INSERT OR IGNORE INTO run_items(run,entry,identity,size,mtime_ns,original_path,status,message,finished_ms) VALUES ")
				args := make([]any, 0, len(chunk)*9)
				for i, f := range chunk {
					if i > 0 {
						b.WriteByte(',')
					}
					b.WriteString("(?,?,?,?,?,?,?,?,?)")
					e := f.entry
					args = append(args, batch.ID, e.ID, e.Identity, e.Size, e.ModifiedNS, f.path, f.status, f.message, f.finished)
				}
				res, err := tx.ExecContext(ctx, b.String(), args...)
				if err != nil {
					return 0, err
				}
				n, err := res.RowsAffected()
				if err != nil {
					return 0, err
				}
				total += n
			}
			return total, nil
		}
		queued := make([]candidate, 0, len(files))
		skippedFiles := make([]candidate, 0)
		for _, f := range files {
			if f.status == "skipped" {
				skippedFiles = append(skippedFiles, f)
			} else {
				queued = append(queued, f)
			}
		}
		if len(queued) > 0 {
			n, err := insertGroup(queued)
			if err != nil {
				return err
			}
			discovered += n
		}
		if len(skippedFiles) > 0 {
			n, err := insertGroup(skippedFiles)
			if err != nil {
				return err
			}
			discovered += n
			skipped += n
		}
		if _, err := tx.ExecContext(ctx, "UPDATE runs SET discovered=discovered+?,skipped=skipped+? WHERE id=?", discovered, skipped, batch.ID); err != nil {
			return err
		}
		return nil
	})
}
