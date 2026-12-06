package library

import (
	"context"
	"database/sql"
	"errors"

	"video-rename/internal/domain"
	"video-rename/internal/storage"
)

// DirectoryNumbering is the numbering of one directory within a tree.
type DirectoryNumbering struct {
	Numbering
	Path string `json:"path"`
}

// PreviewNumberingTreeWithProgress previews numbering for every directory under
// parent and reports progress; progress may be nil. It refreshes every real
// directory, including ones never visited in the UI. Parent-first order keeps
// parent fingerprints valid while applying batches (renaming in a child changes
// that child's directory mtime).
func (l *Library) PreviewNumberingTreeWithProgress(ctx context.Context, parent int64, settings domain.NumberingSettings, progress func(int64, int, int)) (result []DirectoryNumbering, err error) {
	visited, files := 0, 0
	if err := domain.ValidateNumberingSettings(settings); err != nil {
		return nil, err
	}
	scanner, err := l.NewDirectoryScanner(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { err = errors.Join(err, scanner.Close()) }()

	result = []DirectoryNumbering{}
	level := []int64{parent}
	for len(level) > 0 {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		// Refresh every directory in this BFS level concurrently using the shared
		// scanner; parent-first order is preserved across levels and within results.
		type scannedLevelDir struct {
			id       int64
			rel      string
			children []int64
			hasMedia bool
		}
		scanned := make([]scannedLevelDir, len(level))
		if err := runParallel(ctx, len(level), func(i int) error {
			id := level[i]
			if _, err := scanner.ScanDirectory(ctx, id); err != nil {
				return err
			}
			path, err := l.Path(ctx, id)
			if err != nil {
				return err
			}
			rel, err := l.RelativePath(path)
			if err != nil {
				return err
			}
			var children []int64
			hasMedia := false
			err = l.db.View(ctx, func(tx *sql.Tx) (err error) {
				rows, err := tx.QueryContext(ctx, `SELECT e.id,e.kind,e.name,COALESCE((SELECT source FROM marks m WHERE m.identity=e.identity AND m.size=e.size AND m.mtime_ns=e.mtime_ns),'') FROM entries e WHERE e.parent=? AND e.present=1 ORDER BY e.name COLLATE NATURAL_NAME,e.id`, id)
				if err != nil {
					return err
				}
				defer func() { err = errors.Join(err, rows.Close()) }()
				for rows.Next() {
					var child int64
					var kind, name, processed string
					if err = rows.Scan(&child, &kind, &name, &processed); err != nil {
						return err
					}
					if kind == "directory" {
						children = append(children, child)
					} else if kind == "file" && (IsImage(name) || IsAudio(name)) && processed != "marked" {
						hasMedia = true
					}
				}
				return rows.Err()
			})
			if err != nil {
				return err
			}
			scanned[i] = scannedLevelDir{id: id, rel: rel, children: children, hasMedia: hasMedia}
			return nil
		}); err != nil {
			return nil, err
		}

		// Preview all directories with media in this BFS level concurrently (safe
		// because previews are read-only on disk and share Savepoint Group Commit),
		// then append in deterministic parent-first order.
		var mediaIndices []int
		for idx, item := range scanned {
			if item.hasMedia {
				mediaIndices = append(mediaIndices, idx)
			}
		}
		previews := make([]Numbering, len(scanned))
		if len(mediaIndices) > 0 {
			if err := runParallel(ctx, len(mediaIndices), func(k int) error {
				idx := mediaIndices[k]
				item := scanned[idx]
				b, err := l.PreviewNumbering(ctx, NumberingRequest{Parent: item.id, Media: "mixed", Sort: "name_asc", Settings: settings})
				if err != nil {
					return inDirectory(err, item.rel)
				}
				previews[idx] = b
				return nil
			}); err != nil {
				return nil, err
			}
		}

		var nextLevel []int64
		for idx, item := range scanned {
			if err := ctx.Err(); err != nil {
				return nil, err
			}
			if progress != nil {
				progress(item.id, visited, files)
			}
			nextLevel = append(nextLevel, item.children...)
			visited++
			if !item.hasMedia {
				continue
			}
			b := previews[idx]
			result = append(result, DirectoryNumbering{Numbering: b, Path: item.rel})
			files += b.Total
			if progress != nil {
				progress(item.id, visited, files)
			}
		}
		level = nextLevel
	}
	return result, nil
}

// NumberingTreeHistory returns the tree numberings recorded under parent.
func (l *Library) NumberingTreeHistory(ctx context.Context, parent int64) ([]DirectoryNumbering, error) {
	if _, err := l.Path(ctx, parent); err != nil {
		return nil, err
	}
	ids, err := storage.ReadValue(ctx, l.db, func(tx *sql.Tx) ([]string, error) {
		rows, err := tx.QueryContext(ctx, `WITH RECURSIVE dirs(id) AS (SELECT ? UNION ALL SELECT e.id FROM entries e JOIN dirs d ON e.parent=d.id WHERE e.present=1 AND e.kind='directory')
	SELECT b.id FROM image_numberings b WHERE b.parent IN (SELECT id FROM dirs) AND b.status<>'preview' ORDER BY b.created DESC,b.id DESC LIMIT 100`, parent)
		if err != nil {
			return nil, err
		}
		return storage.CollectRows(rows, func(rows *sql.Rows) (string, error) {
			var id string
			err := rows.Scan(&id)
			return id, err
		})
	})
	if err != nil {
		return nil, err
	}
	// Release the ID snapshot before methods that acquire their own read transactions.
	result := []DirectoryNumbering{}
	for _, id := range ids {
		b, err := l.Numbering(ctx, id)
		if err != nil {
			return nil, err
		}
		path, err := l.Path(ctx, b.Parent)
		if err != nil {
			return nil, err
		}
		rel, err := l.RelativePath(path)
		if err != nil {
			return nil, err
		}
		b.Items = nil
		result = append(result, DirectoryNumbering{Numbering: b, Path: rel})
	}
	return result, nil
}
