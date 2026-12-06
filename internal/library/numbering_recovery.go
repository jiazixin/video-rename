package library

import (
	"context"
	"database/sql"
	"errors"
	"os"
	"path/filepath"

	"video-rename/internal/domain"
	"video-rename/internal/storage"
)

// Resolve a crash between filesystem rename and journal completion without guessing.
func (l *Library) reconcileNumbering(ctx context.Context, b *Numbering, root MediaRoot, path string) error {
	exact := map[string]bool{}
	err := scanNumberingDirectory(ctx, path, func(entry os.DirEntry) error {
		exact[entry.Name()] = true
		return nil
	})
	if err != nil {
		return err
	}
	var updated []*NumberingItem
	for idx := range b.Items {
		if err := ctx.Err(); err != nil {
			return err
		}
		i := &b.Items[idx]
		current := exact[i.Current] && numberingMatch(root, filepath.Join(path, i.Current), *i)
		if i.Pending != "" {
			pending := exact[i.Pending] && numberingMatch(root, filepath.Join(path, i.Pending), *i)
			if current == pending {
				return domain.Fail(domain.KindInternal, domain.Failure{Reason: domain.ReasonNumberingItemAmbiguous, Message: "file location is ambiguous; manual review needed", Details: map[string]any{"media": b.Media, "name": i.Old}})
			}
			if pending {
				i.Current = i.Pending
			}
			updated = append(updated, i)
		} else if !current {
			return domain.Fail(domain.KindInternal, domain.Failure{Reason: domain.ReasonNumberingItemModified, Message: "file was modified externally; manual review needed", Details: map[string]any{"media": b.Media, "name": i.Old}})
		}
	}
	if len(updated) > 0 {
		if err := l.db.Write(ctx, func(tx *sql.Tx) (err error) {
			stmt, err := tx.PrepareContext(ctx, "UPDATE image_numbering_items SET current_name=?,pending_name='' WHERE batch=? AND entry=?")
			if err != nil {
				return err
			}
			defer func() { err = errors.Join(err, stmt.Close()) }()
			for _, i := range updated {
				if _, err := stmt.ExecContext(ctx, i.Current, b.ID, i.Entry); err != nil {
					return err
				}
			}
			return nil
		}); err != nil {
			return err
		}
		for _, i := range updated {
			i.Pending = ""
		}
	}
	return syncNumberingDir(path)
}
func (l *Library) rollbackNumbering(ctx context.Context, b *Numbering, root MediaRoot, path string) error {
	if _, err := storage.WriteValue(ctx, l.db, func(tx *sql.Tx) (sql.Result, error) {
		return tx.ExecContext(ctx, "UPDATE image_numberings SET status='rollback' WHERE id=?", b.ID)
	}); err != nil {
		return err
	}
	b.Status = "rollback"
	if err := l.reconcileNumbering(ctx, b, root, path); err != nil {
		return err
	}
	// Stage first, including final names that may occupy another item's original name.
	var toTemp, toOld []numberingMovePlan
	for idx := range b.Items {
		i := &b.Items[idx]
		if i.Current != i.Old {
			if i.Current != i.Temp {
				toTemp = append(toTemp, numberingMovePlan{item: i, target: i.Temp})
			}
			toOld = append(toOld, numberingMovePlan{item: i, target: i.Old})
		}
	}
	if err := l.moveNumberingPhase(ctx, b, path, toTemp, nil); err != nil {
		return err
	}
	return l.moveNumberingPhase(ctx, b, path, toOld, nil)
}
func (l *Library) recoverNumberings(ctx context.Context) error {
	var ids []string
	err := l.db.View(ctx, func(tx *sql.Tx) error {
		rows, err := tx.QueryContext(ctx, "SELECT id FROM image_numberings WHERE status IN ('running','rollback','review') ORDER BY created")
		if err != nil {
			return err
		}
		ids, err = storage.CollectRows(rows, func(rows *sql.Rows) (string, error) {
			var id string
			err := rows.Scan(&id)
			return id, err
		})
		return err
	})
	if err != nil {
		return err
	}
	for _, id := range ids {
		if _, err = l.recoverNumbering(ctx, id); err != nil {
			return err
		}
	}
	return nil
}

// RecoverNumbering resumes or rolls back the interrupted numbering id.
func (l *Library) RecoverNumbering(ctx context.Context, id string) (Numbering, error) {
	if err := l.lockNumbering(ctx); err != nil {
		return Numbering{}, err
	}
	defer l.mu.Unlock()
	return l.recoverNumbering(ctx, id)
}
func (l *Library) recoverNumbering(ctx context.Context, id string) (Numbering, error) {
	b, err := l.Numbering(ctx, id)
	if err != nil {
		return b, err
	}
	if b.Status != "running" && b.Status != "rollback" && b.Status != "review" {
		return b, nil
	}
	path, err := l.Path(ctx, b.Parent)
	var root MediaRoot
	if err == nil {
		root, _, err = l.rootPath(path)
	}
	if err == nil {
		err = l.rollbackNumbering(ctx, &b, root, path)
	}
	b.Status = "rolled_back"
	b.Error = domain.Record{Code: "numbering_interrupted_restored", Message: "interrupted numbering was rolled back", Details: map[string]any{"media": b.Media}}
	if err != nil {
		b.Status = "review"
		b.Error = domain.Record{Code: "numbering_recovery_incomplete", Message: "numbering recovery incomplete: " + err.Error(), Details: map[string]any{"media": b.Media, "recovery": domain.RecordOf(err)}}
		if diagnostic, ok := errors.AsType[*domain.JobError](err); ok {
			b.ProcessingLog += "\nrecovery failure:\n" + diagnostic.ProcessingLog
		}
	}
	_, dbErr := storage.WriteValue(ctx, l.db, func(tx *sql.Tx) (sql.Result, error) {
		return tx.ExecContext(ctx, "UPDATE image_numberings SET status=?,error=? WHERE id=?", b.Status, b.numberingErrorRecord(), id)
	})
	return b, dbErr
}
