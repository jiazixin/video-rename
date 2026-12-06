package library

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"sync/atomic"

	"video-rename/internal/domain"
	"video-rename/internal/rename"
	"video-rename/internal/storage"
)

// ApplyNumbering applies the previewed numbering id and reports progress;
// progress may be nil.
func (l *Library) ApplyNumbering(ctx context.Context, id string, progress func(int, int)) (Numbering, error) {
	if err := l.lockNumbering(ctx); err != nil {
		return Numbering{}, err
	}
	defer l.mu.Unlock()
	b, err := l.Numbering(ctx, id)
	if err != nil {
		return b, err
	}
	if b.Status == "committed" || b.Status == "restored" {
		return b, nil
	}
	if b.Status != "preview" {
		return b, domain.Fail(domain.KindConflict, domain.Failure{Reason: domain.ReasonNumberingNotPreview, Message: "numbering batch is not a preview", Details: map[string]any{"status": b.Status}})
	}
	if l.broken != nil {
		return b, errHalted
	}
	if err = l.CheckAvailable(ctx, b.Parent); err != nil {
		return b, err
	}
	if l.Busy != nil && l.Busy(ctx, b.Parent) {
		return b, domain.Fail(domain.KindConflict, domain.Failure{Reason: domain.ReasonDescendantBusy, Message: "a descendant has an active job"})
	}
	path, err := l.Path(ctx, b.Parent)
	if err != nil {
		return b, err
	}
	root, _, err := l.rootPath(path)
	if err != nil {
		return b, err
	}
	fingerprint, fpEntries, err := directoryFingerprintWithEntries(ctx, root, path)
	if err != nil {
		return b, err
	}
	if fingerprint != b.Fingerprint {
		return b, numberingFingerprintFailure(path, b, fingerprint)
	}
	if b.UndoOf != "" {
		original, err := l.Numbering(ctx, b.UndoOf)
		if err != nil {
			return b, err
		}
		if original.Status != "committed" {
			return b, domain.Fail(domain.KindConflict, domain.Failure{Reason: domain.ReasonNumberingOriginalUnavailable, Message: "original batch is restored or unavailable"})
		}
	}
	if err := l.validateNumberingItems(ctx, &b, fpEntries); err != nil {
		return b, err
	}
	b.Status = "running"
	if err = l.performNumbering(ctx, &b, path, progress); err != nil {
		// Cancellation is one of the failures recovered here; the rollback and
		// its records must finish after ctx ends.
		ctx, cancel := storage.Detach(ctx)
		defer cancel()
		// A failed COMMIT can have an uncertain outcome. Inspect durable state
		// before moving files back; if the database is unavailable, let startup recover.
		persisted, readErr := l.Numbering(ctx, id)
		if readErr != nil {
			l.broken = readErr
			return b, domain.Fail(domain.KindInternal, domain.Failure{Reason: domain.ReasonNumberingUnconfirmed, Message: "numbering result needs review; restart to recover"}).Wrap(readErr)
		}
		if persisted.Status == "committed" {
			return persisted, nil
		}
		b = persisted
		cause := err
		if diagnostic, ok := errors.AsType[*domain.JobError](cause); ok {
			b.ProcessingLog = diagnostic.ProcessingLog
		}
		b.Error = domain.RecordOf(cause)
		// Save the captured failure before rollback changes the filesystem.
		if _, saveErr := storage.WriteValue(ctx, l.db, func(tx *sql.Tx) (sql.Result, error) {
			return tx.ExecContext(ctx, "UPDATE image_numberings SET error=? WHERE id=?", b.numberingErrorRecord(), id)
		}); saveErr != nil {
			l.broken = saveErr
			return b, domain.Fail(domain.KindInternal, domain.Failure{Reason: domain.ReasonNumberingEvidenceUnsaved, Message: "saving the numbering failure failed; restart to review"}).Wrap(saveErr)
		}
		if recovery := l.rollbackNumbering(ctx, &b, root, path); recovery != nil {
			b.Status = "review"
			b.Error = domain.Record{Code: "numbering_recovery_incomplete", Message: fmt.Sprintf("%v; recovery incomplete: %v", cause, recovery), Details: map[string]any{"media": b.Media, "cause": domain.RecordOf(cause), "recovery": domain.RecordOf(recovery)}}
			if diagnostic, ok := errors.AsType[*domain.JobError](recovery); ok {
				b.ProcessingLog += "\nrecovery failure:\n" + diagnostic.ProcessingLog
			}
		} else {
			b.Status = "rolled_back"
			b.Error = domain.Record{Code: "numbering_rolled_back", Message: "numbering failed; original names restored: " + cause.Error(), Details: map[string]any{"cause": domain.RecordOf(cause)}}
		}
		if _, dbErr := storage.WriteValue(ctx, l.db, func(tx *sql.Tx) (sql.Result, error) {
			return tx.ExecContext(ctx, "UPDATE image_numberings SET status=?,error=? WHERE id=?", b.Status, b.numberingErrorRecord(), id)
		}); dbErr != nil {
			l.broken = dbErr
		}
		return b, &domain.JobError{Code: domain.ErrorCode(b.Error.Code), Message: b.Error.Message, Details: b.Error.Details, ProcessingLog: b.ProcessingLog}
	}
	return l.Numbering(ctx, id)
}

func (l *Library) validateNumberingItems(ctx context.Context, b *Numbering, fpEntries []numberingEntrySnapshot) error {
	if len(b.Items) == 0 {
		return nil
	}
	fpByName := make(map[string]numberingEntrySnapshot, len(fpEntries))
	for _, entry := range fpEntries {
		fpByName[entry.Name] = entry
	}
	entryIDs := make([]int64, len(b.Items))
	for idx, item := range b.Items {
		entryIDs[idx] = item.Entry
	}
	var entriesByID map[int64]Entry
	var availErr error
	if err := l.db.View(ctx, func(tx *sql.Tx) error {
		pending, err := readPendingOperations(ctx, tx)
		if err != nil {
			return err
		}
		loaded, err := getEntries(ctx, tx, entryIDs)
		if err != nil {
			return err
		}
		entriesByID = make(map[int64]Entry, len(loaded))
		for _, e := range loaded {
			entriesByID[e.ID] = e
		}
		if pending.numbering || pending.rename {
			for _, id := range entryIDs {
				if err := pending.check(ctx, tx, id); err != nil {
					availErr = err
					return nil
				}
			}
		}
		return nil
	}); err != nil {
		return err
	}
	busyFlags := l.checkBusyBatch(ctx, entryIDs)
	for idx, i := range b.Items {
		if err := ctx.Err(); err != nil {
			return err
		}
		e, ok := entriesByID[i.Entry]
		if !ok {
			return sql.ErrNoRows
		}
		if b.UndoOf == "" && e.Processed == "marked" {
			return domain.Fail(domain.KindConflict, domain.Failure{Reason: domain.ReasonNumberingItemMarked, Message: "file is marked to skip numbering; preview again", Details: map[string]any{"media": b.Media, "name": e.Name}})
		}
		obs, exists := fpByName[i.Old]
		match := exists && obs.Type == regularFileTypeString && obs.Identity == i.Identity && obs.Size == i.Size && obs.ModifiedNS == i.ModifiedNS
		if e.Parent != b.Parent || e.Version != i.Version || e.Name != i.Old || !match {
			return domain.Fail(domain.KindConflict, domain.Failure{Reason: domain.ReasonNumberingItemChanged, Message: "file changed; preview again", Details: map[string]any{"media": b.Media, "name": i.Old}})
		}
		if availErr != nil {
			return availErr
		}
		if e.TaskStatus != "" || busyFlags[idx] {
			return domain.Fail(domain.KindConflict, domain.Failure{Reason: domain.ReasonNumberingItemBusy, Message: "a file has an active job", Details: map[string]any{"media": b.Media}})
		}
		if i.UndoOf != 0 && e.RestoreID != i.UndoOf {
			return domain.Fail(domain.KindConflict, domain.Failure{Reason: domain.ReasonNumberingItemRenamed, Message: "a file was renamed later; the batch cannot be restored", Details: map[string]any{"media": b.Media}})
		}
	}
	return nil
}

// moveNumberingOptions groups the inputs for moveNumbering.
type moveNumberingOptions struct {
	Batch  *Numbering
	Item   *NumberingItem
	Path   string
	Target string
}

// Persist the intent before each no-replace move, then fsync before recording completion.
func (l *Library) moveNumbering(ctx context.Context, params moveNumberingOptions) error {
	b, i, path, target := params.Batch, params.Item, params.Path, params.Target

	if i.Current == target {
		return nil
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	// A started move records its intent and result even if ctx ends meanwhile.
	ctx, cancel := storage.Detach(ctx)
	defer cancel()
	if checked, err := l.Path(ctx, b.Parent); err != nil || checked != path {
		return errors.New("parent directory changed")
	}
	dir, root, err := l.openDirectory(ctx, b.Parent)
	if err != nil {
		return err
	}
	defer dir.Close()
	snap, err := directorySnapshot(dir, i.Current)
	if err != nil || !root.matches(snap, i.Identity) || snap.Size != i.Size || stamp(snap) != i.ModifiedNS {
		return domain.Fail(domain.KindConflict, domain.Failure{Reason: domain.ReasonNumberingItemChanged, Message: "file identity or content changed", Details: map[string]any{"media": b.Media, "name": i.Current}})
	}
	l.indexEpoch.Add(1)
	if _, err := storage.WriteValue(ctx, l.db, func(tx *sql.Tx) (sql.Result, error) {
		return tx.ExecContext(ctx, "UPDATE image_numbering_items SET pending_name=? WHERE batch=? AND entry=?", target, b.ID, i.Entry)
	}); err != nil {
		return err
	}
	i.Pending = target
	if err := rename.NoReplaceAt(int(dir.Fd()), i.Current, target); err != nil {
		return numberingMoveFailure(ctx, numberingMoveFailureOptions{Root: root, Batch: b, Item: i, Path: path, Target: target, Cause: err})
	}
	if err := dir.Sync(); err != nil {
		return err
	}
	if _, err := l.Path(ctx, b.Parent); err != nil {
		return err
	}
	if _, err := storage.WriteValue(ctx, l.db, func(tx *sql.Tx) (sql.Result, error) {
		return tx.ExecContext(ctx, "UPDATE image_numbering_items SET current_name=?,pending_name='' WHERE batch=? AND entry=?", target, b.ID, i.Entry)
	}); err != nil {
		return err
	}
	i.Current = target
	i.Pending = ""
	return nil
}

type numberingMovePlan struct {
	item   *NumberingItem
	target string
}

// runDisjointMoves executes n independent directory moves concurrently when
// n > 16, stopping remaining workers on the first error or context cancellation.
func runDisjointMoves(ctx context.Context, n int, fn func(int) error) error {
	if n <= 16 {
		for i := range n {
			if err := ctx.Err(); err != nil {
				return err
			}
			if err := fn(i); err != nil {
				return err
			}
		}
		return nil
	}
	workers := min(max(runtime.GOMAXPROCS(0), 4), 8, n)
	var (
		next     atomic.Int64
		stop     atomic.Bool
		errOnce  sync.Once
		firstErr error
		wg       sync.WaitGroup
	)
	recordErr := func(err error) {
		if err != nil {
			stop.Store(true)
			errOnce.Do(func() { firstErr = err })
		}
	}
	for range workers {
		wg.Go(func() {
			for {
				if stop.Load() {
					return
				}
				if err := ctx.Err(); err != nil {
					recordErr(err)
					return
				}
				idx := int(next.Add(1) - 1)
				if idx >= n {
					return
				}
				if err := fn(idx); err != nil {
					recordErr(err)
					return
				}
			}
		})
	}
	wg.Wait()
	return firstErr
}

// moveNumberingPhase executes a disjoint phase of numbering moves (e.g. Old->Temp
// or Temp->New) with one durable intent journal write before moving, per-file
// pinned Fstatat + atomic NoReplaceAt moves, one directory fsync, parent path
// verification, and one durable completion write. Because every pending_name is
// persisted before any rename starts, a crash or cancellation mid-phase is
// deterministically reconciled by reconcileNumbering.
func (l *Library) moveNumberingPhase(ctx context.Context, b *Numbering, path string, moves []numberingMovePlan, progress func(int, int)) (err error) {
	if len(moves) == 0 {
		return nil
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if checked, err := l.Path(ctx, b.Parent); err != nil || checked != path {
		return errors.New("parent directory changed")
	}
	dir, root, err := l.openDirectory(ctx, b.Parent)
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, dir.Close()) }()

	// Persist all pending_name intents for this phase in one WAL/FULL transaction
	// before performing any rename on disk.
	writeCtx, cancel := storage.Detach(ctx)
	defer cancel()
	l.indexEpoch.Add(1)
	if err := l.db.Write(writeCtx, func(tx *sql.Tx) (err error) {
		stmt, err := tx.PrepareContext(writeCtx, "UPDATE image_numbering_items SET pending_name=? WHERE batch=? AND entry=?")
		if err != nil {
			return err
		}
		defer func() { err = errors.Join(err, stmt.Close()) }()
		for _, m := range moves {
			if _, err := stmt.ExecContext(writeCtx, m.target, b.ID, m.item.Entry); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		return err
	}
	for _, m := range moves {
		m.item.Pending = m.target
	}

	dirFD := int(dir.Fd())
	moveOne := func(idx int) error {
		m := moves[idx]
		i := m.item
		snap, err := directorySnapshot(dir, i.Current)
		if err != nil || !root.matches(snap, i.Identity) || snap.Size != i.Size || stamp(snap) != i.ModifiedNS {
			return domain.Fail(domain.KindConflict, domain.Failure{Reason: domain.ReasonNumberingItemChanged, Message: "file identity or content changed", Details: map[string]any{"media": b.Media, "name": i.Current}})
		}
		if err := rename.NoReplaceAt(dirFD, i.Current, m.target); err != nil {
			return numberingMoveFailure(writeCtx, numberingMoveFailureOptions{Root: root, Batch: b, Item: i, Path: path, Target: m.target, Cause: err})
		}
		return nil
	}
	if progress == nil {
		if err := runDisjointMoves(ctx, len(moves), moveOne); err != nil {
			return err
		}
	} else {
		for idx := range moves {
			if err := ctx.Err(); err != nil {
				return err
			}
			if err := moveOne(idx); err != nil {
				return err
			}
			progress(idx+1, b.Changed)
		}
	}
	if err := dir.Sync(); err != nil {
		return err
	}
	if _, err := l.Path(writeCtx, b.Parent); err != nil {
		return err
	}
	if err := l.db.Write(writeCtx, func(tx *sql.Tx) (err error) {
		stmt, err := tx.PrepareContext(writeCtx, "UPDATE image_numbering_items SET current_name=?,pending_name='' WHERE batch=? AND entry=?")
		if err != nil {
			return err
		}
		defer func() { err = errors.Join(err, stmt.Close()) }()
		for _, m := range moves {
			if _, err := stmt.ExecContext(writeCtx, m.target, b.ID, m.item.Entry); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		return err
	}
	for _, m := range moves {
		m.item.Current = m.target
		m.item.Pending = ""
	}
	return nil
}

func syncNumberingDir(path string) error {
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	return f.Sync()
}

func (l *Library) performNumbering(ctx context.Context, b *Numbering, path string, progress func(int, int)) (err error) {
	changedItems := make([]*NumberingItem, 0, b.Changed)
	for idx := range b.Items {
		i := &b.Items[idx]
		if i.Old != i.New {
			changedItems = append(changedItems, i)
		}
	}

	if len(changedItems) == 0 {
		if _, err := storage.WriteValue(ctx, l.db, func(tx *sql.Tx) (sql.Result, error) {
			return tx.ExecContext(ctx, "UPDATE image_numberings SET status='running' WHERE id=?", b.ID)
		}); err != nil {
			return err
		}
	} else {
		if checked, err := l.Path(ctx, b.Parent); err != nil || checked != path {
			return errors.New("parent directory changed")
		}
		dir, root, err := l.openDirectory(ctx, b.Parent)
		if err != nil {
			return err
		}
		defer func() { err = errors.Join(err, dir.Close()) }()

		writeCtx, cancel := storage.Detach(ctx)
		defer cancel()
		l.indexEpoch.Add(1)

		// TX 1: Mark batch running and persist Phase 1 (Old -> Temp) pending intents
		// in one WAL/FULL transaction before any rename executes on disk.
		if err := l.db.Write(writeCtx, func(tx *sql.Tx) error {
			if _, err := tx.ExecContext(writeCtx, "UPDATE image_numberings SET status='running' WHERE id=?", b.ID); err != nil {
				return err
			}
			_, err := tx.ExecContext(writeCtx, "UPDATE image_numbering_items SET pending_name=temp_name WHERE batch=? AND old_name<>new_name AND current_name<>temp_name", b.ID)
			return err
		}); err != nil {
			return err
		}
		for _, i := range changedItems {
			if i.Current != i.Temp {
				i.Pending = i.Temp
			}
		}

		// Phase 1: move every changed item Old -> Temp on the pinned directory fd.
		// Old and Temp names are mutually disjoint, so moves can run concurrently.
		dirFD := int(dir.Fd())
		if err := runDisjointMoves(ctx, len(changedItems), func(idx int) error {
			i := changedItems[idx]
			if i.Current == i.Temp {
				return nil
			}
			snap, err := directorySnapshot(dir, i.Current)
			if err != nil || !root.matches(snap, i.Identity) || snap.Size != i.Size || stamp(snap) != i.ModifiedNS {
				return domain.Fail(domain.KindConflict, domain.Failure{Reason: domain.ReasonNumberingItemChanged, Message: "file identity or content changed", Details: map[string]any{"media": b.Media, "name": i.Current}})
			}
			if err := rename.NoReplaceAt(dirFD, i.Current, i.Temp); err != nil {
				return numberingMoveFailure(writeCtx, numberingMoveFailureOptions{Root: root, Batch: b, Item: i, Path: path, Target: i.Temp, Cause: err})
			}
			return nil
		}); err != nil {
			return err
		}
		if err := dir.Sync(); err != nil {
			return err
		}
		if _, err := l.Path(writeCtx, b.Parent); err != nil {
			return err
		}

		// TX 2: Record Phase 1 completion (current_name = temp_name) AND Phase 2
		// intent (pending_name = new_name) in one single set-based SQL statement.
		if err := l.db.Write(writeCtx, func(tx *sql.Tx) error {
			_, err := tx.ExecContext(writeCtx, "UPDATE image_numbering_items SET current_name=temp_name,pending_name=new_name WHERE batch=? AND old_name<>new_name", b.ID)
			return err
		}); err != nil {
			return err
		}
		for _, i := range changedItems {
			i.Current = i.Temp
			i.Pending = i.New
		}

		// Phase 2: move every changed item Temp -> New on the pinned directory fd.
		// When progress is nil, Temp and New names are mutually disjoint and run
		// concurrently; when progress is set, run in order on the caller goroutine
		// so progress hooks observe sequential staging state.
		movePhase2 := func(idx int) error {
			i := changedItems[idx]
			snap, err := directorySnapshot(dir, i.Current)
			if err != nil || !root.matches(snap, i.Identity) || snap.Size != i.Size || stamp(snap) != i.ModifiedNS {
				return domain.Fail(domain.KindConflict, domain.Failure{Reason: domain.ReasonNumberingItemChanged, Message: "file identity or content changed", Details: map[string]any{"media": b.Media, "name": i.Current}})
			}
			if err := rename.NoReplaceAt(dirFD, i.Current, i.New); err != nil {
				return numberingMoveFailure(writeCtx, numberingMoveFailureOptions{Root: root, Batch: b, Item: i, Path: path, Target: i.New, Cause: err})
			}
			return nil
		}
		if progress == nil {
			if err := runDisjointMoves(ctx, len(changedItems), movePhase2); err != nil {
				return err
			}
		} else {
			for idx := range changedItems {
				if err := ctx.Err(); err != nil {
					return err
				}
				if err := movePhase2(idx); err != nil {
					return err
				}
				progress(idx+1, b.Changed)
			}
		}
		if err := dir.Sync(); err != nil {
			return err
		}
		if _, err := l.Path(writeCtx, b.Parent); err != nil {
			return err
		}
	}

	// TX 3: Commit all entries, operations, marks, events, directory_items, and
	// batch status using set-based SQL and multi-row INSERTs, then verify disk
	// identity before COMMIT.
	return l.db.Write(ctx, func(tx *sql.Tx) error {
		if err := ctx.Err(); err != nil {
			return err
		}
		if len(changedItems) > 0 {
			// Temporarily free database name uniqueness within the same transaction.
			if _, err := tx.ExecContext(ctx, `UPDATE entries SET name=(SELECT i.temp_name FROM image_numbering_items i WHERE i.batch=? AND i.entry=entries.id) WHERE id IN (SELECT entry FROM image_numbering_items WHERE batch=? AND old_name<>new_name)`, b.ID, b.ID); err != nil {
				return err
			}
			source := "manual"
			if b.UndoOf != "" {
				source = "restore"
			}
			now := storage.Now()
			relDir, _ := l.RelativePath(path)
			joinRel := func(name string) string {
				if relDir == "" || relDir == "." {
					return name
				}
				return filepath.Join(relDir, name)
			}

			// Multi-row INSERT operations RETURNING id.
			opIDs := make([]int64, len(changedItems))
			for start := 0; start < len(changedItems); start += sqlMultiInsertChunk {
				end := min(start+sqlMultiInsertChunk, len(changedItems))
				chunk := changedItems[start:end]
				query := buildMultiInsertSQL("INSERT INTO operations(entry,parent,old_name,new_name,identity,size,mtime_ns,kind,source,status,undo_of,request_key,created) VALUES", "(?,?,?,?,?,?,?,'file',?,'committed',?,?,?)", len(chunk)) + " RETURNING id"
				args := make([]any, 0, len(chunk)*11)
				for _, i := range chunk {
					args = append(args, i.Entry, b.Parent, i.Old, i.New, i.Identity, i.Size, i.ModifiedNS, source, i.UndoOf, "numbering:"+b.ID+fmt.Sprint(i.Entry), now)
				}
				rows, err := tx.QueryContext(ctx, query, args...)
				if err != nil {
					return err
				}
				ids, err := storage.CollectRows(rows, func(rows *sql.Rows) (int64, error) {
					var oid int64
					err := rows.Scan(&oid)
					return oid, err
				})
				if err != nil {
					return err
				}
				if len(ids) != len(chunk) {
					return fmt.Errorf("inserted %d numbering operations, got %d IDs", len(chunk), len(ids))
				}
				copy(opIDs[start:end], ids)
			}

			// Multi-row INSERT events.
			for start := 0; start < len(changedItems); start += sqlMultiInsertChunk {
				end := min(start+sqlMultiInsertChunk, len(changedItems))
				chunk := changedItems[start:end]
				query := buildMultiInsertSQL("INSERT INTO events(category,action,entry,operation,run,old_path,new_path,created,raw_request,raw_response) VALUES", "('success',?,?,?,0,?,?,?,'','')", len(chunk))
				args := make([]any, 0, len(chunk)*6)
				for offset, i := range chunk {
					args = append(args, source, i.Entry, opIDs[start+offset], joinRel(i.Old), joinRel(i.New), now)
				}
				if _, err := tx.ExecContext(ctx, query, args...); err != nil {
					return err
				}
			}

			// Multi-row marks update (restore deletes marks; numbering upserts while
			// preserving explicit 'marked' protection on images/audio).
			if source == "restore" {
				for start := 0; start < len(changedItems); start += sqlMultiInsertChunk {
					end := min(start+sqlMultiInsertChunk, len(changedItems))
					chunk := changedItems[start:end]
					query := "DELETE FROM marks WHERE (identity,size,mtime_ns) IN (" + buildMultiInsertSQL("VALUES", "(?,?,?)", len(chunk)) + ")"
					args := make([]any, 0, len(chunk)*3)
					for _, i := range chunk {
						args = append(args, i.Identity, i.Size, i.ModifiedNS)
					}
					if _, err := tx.ExecContext(ctx, query, args...); err != nil {
						return err
					}
				}
			} else {
				for start := 0; start < len(changedItems); start += sqlMultiInsertChunk {
					end := min(start+sqlMultiInsertChunk, len(changedItems))
					chunk := changedItems[start:end]
					query := buildMultiInsertSQL("INSERT INTO marks(identity,size,mtime_ns,source,operation) VALUES", "(?,?,?,?,?)", len(chunk)) +
						" ON CONFLICT(identity,size,mtime_ns) DO UPDATE SET source=CASE WHEN marks.source='marked' THEN marks.source ELSE excluded.source END,operation=CASE WHEN marks.source='marked' THEN marks.operation ELSE excluded.operation END"
					args := make([]any, 0, len(chunk)*5)
					for offset, i := range chunk {
						args = append(args, i.Identity, i.Size, i.ModifiedNS, source, opIDs[start+offset])
					}
					if _, err := tx.ExecContext(ctx, query, args...); err != nil {
						return err
					}
				}
			}

			// Set-based updates for entries, directory_items, undone operations, and numbering items.
			if _, err := tx.ExecContext(ctx, `UPDATE entries SET name=i.new_name,version=entries.version+1,size=i.size,mtime_ns=i.mtime_ns FROM image_numbering_items i WHERE entries.id=i.entry AND i.batch=? AND i.old_name<>i.new_name`, b.ID); err != nil {
				return err
			}
			if _, err := tx.ExecContext(ctx, `UPDATE directory_items SET name=i.new_name FROM image_numbering_items i WHERE directory_items.dir=? AND directory_items.entry=i.entry AND i.batch=? AND i.old_name<>i.new_name`, b.Parent, b.ID); err != nil {
				return err
			}
			if b.UndoOf != "" {
				if _, err := tx.ExecContext(ctx, `UPDATE operations SET undone=1 WHERE id IN (SELECT undo_of FROM image_numbering_items WHERE batch=? AND undo_of<>0)`, b.ID); err != nil {
					return err
				}
			}
			if _, err := tx.ExecContext(ctx, `UPDATE image_numbering_items SET operation=o.id,current_name=image_numbering_items.new_name,pending_name='' FROM operations o WHERE image_numbering_items.batch=? AND image_numbering_items.old_name<>image_numbering_items.new_name AND o.request_key='numbering:'||?||image_numbering_items.entry`, b.ID, b.ID); err != nil {
				return err
			}
		}
		if _, err := tx.ExecContext(ctx, "UPDATE image_numberings SET status='committed',error='' WHERE id=?", b.ID); err != nil {
			return err
		}
		if b.UndoOf != "" {
			if _, err := tx.ExecContext(ctx, "UPDATE image_numberings SET status='restored' WHERE id=?", b.UndoOf); err != nil {
				return err
			}
		}
		// Storage writes may wait while external processes replace the files.
		// Reject that outcome before committing any success record, including
		// batches whose numbering leaves some of the original names unchanged.
		return l.verifyNumberingCommit(ctx, tx, b)
	})
}

func (l *Library) verifyNumberingCommit(ctx context.Context, tx *sql.Tx, b *Numbering) (err error) {
	dir, root, err := l.openDirectoryTx(ctx, tx, b.Parent)
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, dir.Close()) }()
	if err := runParallel(ctx, len(b.Items), func(i int) error {
		item := b.Items[i]
		operation := Operation{Kind: "file", Identity: item.Identity, Size: item.Size, ModifiedNS: item.ModifiedNS}
		if err := root.verifyOperationFile(dir, item.New, operation); err != nil {
			return domain.Fail(domain.KindConflict, domain.Failure{Reason: domain.ReasonNumberingItemChanged, Message: "file changed before commit", Details: map[string]any{"media": b.Media, "name": item.New}}).Wrap(err)
		}
		return nil
	}); err != nil {
		return err
	}
	// Re-verify the ancestor chain after checking every leaf.
	verifyDir, _, err := l.openDirectoryTx(ctx, tx, b.Parent)
	if err != nil {
		return err
	}
	return verifyDir.Close()
}
