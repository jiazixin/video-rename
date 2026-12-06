package library

import (
	"context"
	"database/sql"

	"video-rename/internal/domain"
	"video-rename/internal/storage"
)

// Numbering is a numbering plan and its state.
type Numbering struct {
	ID            string          `json:"id"`
	Parent        int64           `json:"parent"`
	Status        string          `json:"status"`
	Created       string          `json:"created"`
	UndoOf        string          `json:"undo_of"`
	Error         domain.Record   `json:"error,omitzero"`
	ProcessingLog string          `json:"processing_log"`
	Total         int             `json:"total"`
	Changed       int             `json:"changed"`
	Items         []NumberingItem `json:"items,omitzero"`
	Fingerprint   string          `json:"-"`
	Media         string          `json:"-"`
}

// Numbering returns numbering id.
func (l *Library) Numbering(ctx context.Context, id string) (Numbering, error) {
	return storage.ReadValue(ctx, l.db, func(tx *sql.Tx) (Numbering, error) {
		var b Numbering
		var stored string
		err := tx.QueryRowContext(ctx, "SELECT id,parent,status,created,fingerprint,undo_of,error,media FROM image_numberings WHERE id=?", id).Scan(&b.ID, &b.Parent, &b.Status, &b.Created, &b.Fingerprint, &b.UndoOf, &stored, &b.Media)
		if err != nil {
			return b, err
		}
		if err = b.decodeNumberingError(stored); err != nil {
			return b, err
		}
		rows, err := tx.QueryContext(ctx, `SELECT entry,version,identity,size,mtime_ns,old_name,new_name,temp_name,current_name,pending_name,operation,undo_of FROM image_numbering_items WHERE batch=? ORDER BY position`, id)
		if err != nil {
			return b, err
		}
		b.Items, err = storage.CollectRows(rows, func(rows *sql.Rows) (NumberingItem, error) {
			var i NumberingItem
			err := rows.Scan(&i.Entry, &i.Version, &i.Identity, &i.Size, &i.ModifiedNS, &i.Old, &i.New, &i.Temp, &i.Current, &i.Pending, &i.Operation, &i.UndoOf)
			return i, err
		})
		if err != nil {
			return b, err
		}
		for _, i := range b.Items {
			if i.Old != i.New {
				b.Changed++
			}
		}
		b.Total = len(b.Items)
		if b.Total == 0 {
			b.Items = nil
		}
		return b, nil
	})
}

// NumberingPageSize is the fixed size of one page of numbering items.
const NumberingPageSize = 100

// NumberingPage is one page of the files in a numbering plan.
type NumberingPage struct {
	Items  []NumberingItem `json:"items"`
	Total  int             `json:"total"`
	Offset int             `json:"offset"`
	Limit  int             `json:"limit"`
}

// NumberingItems returns the page of numbering id that starts at offset, in
// plan order. An offset past the end selects the last page.
func (l *Library) NumberingItems(ctx context.Context, id string, offset int) (NumberingPage, error) {
	return storage.ReadValue(ctx, l.db, func(tx *sql.Tx) (NumberingPage, error) {
		page := NumberingPage{Items: []NumberingItem{}, Limit: NumberingPageSize}
		var exists bool
		if err := tx.QueryRowContext(ctx, "SELECT 1 FROM image_numberings WHERE id=?", id).Scan(&exists); err != nil {
			return page, err
		}
		if err := tx.QueryRowContext(ctx, "SELECT count(*) FROM image_numbering_items WHERE batch=?", id).Scan(&page.Total); err != nil {
			return page, err
		}
		if page.Total == 0 {
			return page, nil
		}
		page.Offset = min(offset, (page.Total-1)/NumberingPageSize*NumberingPageSize)
		rows, err := tx.QueryContext(ctx, "SELECT entry,old_name,new_name FROM image_numbering_items WHERE batch=? ORDER BY position LIMIT ? OFFSET ?", id, NumberingPageSize, page.Offset)
		if err != nil {
			return page, err
		}
		page.Items, err = storage.CollectRows(rows, func(rows *sql.Rows) (NumberingItem, error) {
			var i NumberingItem
			err := rows.Scan(&i.Entry, &i.Old, &i.New)
			return i, err
		})
		return page, err
	})
}

// NumberingHistory returns the numberings of media under parent.
func (l *Library) NumberingHistory(ctx context.Context, parent int64, media string) ([]Numbering, error) {
	return storage.ReadValue(ctx, l.db, func(tx *sql.Tx) ([]Numbering, error) {
		if _, err := mediaOf(media); err != nil {
			return nil, err
		}
		rows, err := tx.QueryContext(ctx, `SELECT b.id,b.parent,b.status,b.created,b.undo_of,b.error,count(i.entry),COALESCE(sum(i.old_name<>i.new_name),0) FROM image_numberings b JOIN image_numbering_items i ON i.batch=b.id WHERE b.parent=? AND b.media=? AND b.status<>'preview' GROUP BY b.id ORDER BY b.created DESC,b.id DESC LIMIT 50`, parent, media)
		if err != nil {
			return nil, err
		}
		return storage.CollectRows(rows, func(rows *sql.Rows) (Numbering, error) {
			var b Numbering
			var stored string
			if err := rows.Scan(&b.ID, &b.Parent, &b.Status, &b.Created, &b.UndoOf, &stored, &b.Total, &b.Changed); err != nil {
				return b, err
			}
			err := b.decodeNumberingError(stored)
			return b, err
		})
	})
}

// PreviewNumberingRestore previews undoing numbering id.
func (l *Library) PreviewNumberingRestore(ctx context.Context, id string) (Numbering, error) {
	if err := l.lockNumbering(ctx); err != nil {
		return Numbering{}, err
	}
	defer l.mu.Unlock()
	original, err := l.Numbering(ctx, id)
	if err != nil {
		return Numbering{}, err
	}
	if original.Status != "committed" || original.UndoOf != "" {
		return Numbering{}, domain.Fail(domain.KindConflict, domain.Failure{Reason: domain.ReasonNumberingNotRestorable, Message: "numbering batch cannot be restored"})
	}
	if err = l.CheckAvailable(ctx, original.Parent); err != nil {
		return Numbering{}, err
	}
	path, err := l.Path(ctx, original.Parent)
	if err != nil {
		return Numbering{}, err
	}
	root, _, err := l.rootPath(path)
	if err != nil {
		return Numbering{}, err
	}
	fingerprint, fpEntries, err := directoryFingerprintWithEntries(ctx, root, path)
	if err != nil {
		return Numbering{}, err
	}
	fpByName := make(map[string]numberingEntrySnapshot, len(fpEntries))
	for _, entry := range fpEntries {
		fpByName[entry.Name] = entry
	}
	var changedItems []NumberingItem
	var entryIDs []int64
	for _, i := range original.Items {
		if i.Old == i.New {
			continue
		}
		changedItems = append(changedItems, i)
		entryIDs = append(entryIDs, i.Entry)
	}
	if len(changedItems) == 0 {
		return Numbering{}, domain.Fail(domain.KindConflict, domain.Failure{Reason: domain.ReasonNumberingNothingToRestore, Message: "batch has nothing to restore", Details: map[string]any{"media": original.Media}})
	}
	loadedEntries, err := l.GetBatch(ctx, entryIDs)
	if err != nil {
		return Numbering{}, err
	}
	byID := make(map[int64]Entry, len(loadedEntries))
	for _, e := range loadedEntries {
		byID[e.ID] = e
	}
	b := Numbering{ID: numberingToken(), Parent: original.Parent, Created: storage.Now(), Status: "preview", Fingerprint: fingerprint, UndoOf: id, Media: original.Media}
	for _, i := range changedItems {
		if err := ctx.Err(); err != nil {
			return Numbering{}, err
		}
		e, ok := byID[i.Entry]
		if !ok {
			return Numbering{}, sql.ErrNoRows
		}
		obs, exists := fpByName[e.Name]
		match := exists && obs.Type == regularFileTypeString && obs.Identity == i.Identity && obs.Size == i.Size && obs.ModifiedNS == i.ModifiedNS
		if e.Parent != b.Parent || e.Name != i.New || e.RestoreID != i.Operation || !match {
			return Numbering{}, domain.Fail(domain.KindConflict, domain.Failure{Reason: domain.ReasonNumberingItemChangedSince, Message: "file changed or was renamed later; the batch cannot be restored", Details: map[string]any{"media": b.Media, "name": i.New}})
		}
		b.Items = append(b.Items, NumberingItem{Entry: e.ID, Version: e.Version, Identity: i.Identity, Size: i.Size, ModifiedNS: i.ModifiedNS, Old: i.New, New: i.Old, UndoOf: i.Operation})
	}
	return l.saveNumberingPreviewWithEntries(ctx, b, root, path, fpEntries)
}
