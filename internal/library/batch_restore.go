package library

import (
	"context"
	"crypto/rand"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"

	"video-rename/internal/domain"
	"video-rename/internal/rename"
	"video-rename/internal/storage"
)

const restoreBatchChunkSize = 256

// BatchRestoreResult reports the outcome of restoring several renames.
type BatchRestoreResult struct {
	Restored int                   `json:"restored"`
	Skipped  int                   `json:"skipped"`
	Failed   int                   `json:"failed"`
	Errors   []BatchRestoreFailure `json:"errors"`
}

// BatchRestoreFailure is one rename that could not be restored.
type BatchRestoreFailure struct {
	Operation int64         `json:"operation"`
	Name      string        `json:"name"`
	Error     domain.Record `json:"error"`
}

// RestoreBatch undoes only successful renames belonging to this finished run.
// Each operation retains the normal identity, conflict and latest-operation checks,
// while operations in the same directory share durable journaling, directory fsync
// and final commit transactions.
func (l *Library) RestoreBatch(ctx context.Context, run int64) (BatchRestoreResult, error) {
	out := BatchRestoreResult{Errors: []BatchRestoreFailure{}}
	var status string
	if err := l.db.View(ctx, func(tx *sql.Tx) error {
		return tx.QueryRowContext(ctx, "SELECT status FROM runs WHERE id=?", run).Scan(&status)
	}); err != nil {
		return out, err
	}
	if domain.ActiveRunStatus(status) {
		return out, domain.Fail(domain.KindConflict, domain.Failure{Reason: domain.ReasonRunActive, Message: "cancel the run and wait for it to finish first"})
	}
	var ops []Operation
	err := l.db.View(ctx, func(tx *sql.Tx) error {
		rows, err := tx.QueryContext(ctx, "SELECT "+operationColumns+" FROM operations WHERE run=? AND source='automatic' AND status='committed' AND undo_of=0 ORDER BY id DESC", run)
		if err != nil {
			return err
		}
		ops, err = storage.CollectRows(rows, func(rows *sql.Rows) (Operation, error) { return scanOp(rows) })
		return err
	})
	if err != nil {
		return out, err
	}
	addFailure := func(op Operation, err error) {
		out.Failed++
		if len(out.Errors) < 100 {
			out.Errors = append(out.Errors, BatchRestoreFailure{Operation: op.ID, Name: op.New, Error: domain.RecordOf(err)})
		}
	}

	// Group restorable operations by parent directory while preserving order.
	groupIndex := make(map[int64]int)
	type parentOps struct {
		parent int64
		ops    []Operation
	}
	var groups []parentOps
	for _, op := range ops {
		if op.Undone {
			out.Skipped++
			continue
		}
		if idx, ok := groupIndex[op.Parent]; ok {
			groups[idx].ops = append(groups[idx].ops, op)
		} else {
			groupIndex[op.Parent] = len(groups)
			groups = append(groups, parentOps{parent: op.Parent, ops: []Operation{op}})
		}
	}

	for _, g := range groups {
		for start := 0; start < len(g.ops); start += restoreBatchChunkSize {
			if err := ctx.Err(); err != nil {
				return out, err
			}
			end := min(start+restoreBatchChunkSize, len(g.ops))
			l.restoreParentChunk(ctx, run, g.parent, g.ops[start:end], &out, addFailure)
		}
	}
	return out, nil
}

func (l *Library) restoreParentChunk(ctx context.Context, run, parent int64, chunk []Operation, out *BatchRestoreResult, addFailure func(Operation, error)) {
	l.mu.Lock()
	defer l.mu.Unlock()

	if l.broken != nil {
		haltedErr := errHalted.Wrap(l.broken)
		for _, op := range chunk {
			addFailure(op, haltedErr)
		}
		return
	}

	entryIDs := make([]int64, len(chunk))
	for i, op := range chunk {
		entryIDs[i] = op.Entry
	}
	busyFlags := l.checkBusyBatch(ctx, entryIDs)

	var (
		entriesByID map[int64]Entry
		availErrs   = make([]error, len(chunk))
		parentChain []Entry
		root        MediaRoot
		parentErr   error
	)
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
			for i, op := range chunk {
				availErrs[i] = pending.check(ctx, tx, op.Entry)
			}
		}
		parentChain, root, parentErr = l.loadDirectoryChainTx(ctx, tx, parent)
		return nil
	}); err != nil {
		for _, op := range chunk {
			addFailure(op, err)
		}
		return
	}

	var dir *os.File
	if parentErr == nil {
		dir, parentErr = openScanDirectory(root, parentChain)
	}
	if dir != nil {
		defer dir.Close()
	}

	type readyItem struct {
		old        Operation
		entry      Entry
		restoreOp  Operation
		requestKey string
		oldrel     string
		newrel     string
		moveErr    error
	}
	ready := make([]readyItem, 0, len(chunk))
	seenEntries := make(map[int64]bool, len(chunk))
	for i, op := range chunk {
		if busyFlags[i] {
			addFailure(op, errBusy)
			continue
		}
		if availErrs[i] != nil {
			addFailure(op, availErrs[i])
			continue
		}
		e, ok := entriesByID[op.Entry]
		if !ok {
			addFailure(op, sql.ErrNoRows)
			continue
		}
		if seenEntries[op.Entry] || e.RestoreID != op.ID || e.Name != op.New {
			addFailure(op, domain.Fail(domain.KindConflict, domain.Failure{Reason: domain.ReasonRestoreNotLatest, Message: "only the latest rename that is not undone can be restored"}))
			continue
		}
		if e.Parent == 0 || e.Kind == "symlink" || e.Kind == "other" {
			addFailure(op, errProtectedEntry)
			continue
		}
		if err := ValidName(op.Old); err != nil {
			addFailure(op, err)
			continue
		}
		if parentErr != nil {
			addFailure(op, parentErr)
			continue
		}
		seenEntries[op.Entry] = true
		ready = append(ready, readyItem{
			old:        op,
			entry:      e,
			requestKey: fmt.Sprintf("batch-restore:%d:%d:%s", run, op.ID, rand.Text()),
		})
	}
	if len(ready) == 0 {
		return
	}

	// Verify current disk identity/size/mtime in parallel on the pinned dir fd.
	statErrs := make([]error, len(ready))
	snaps := make([]domain.Snapshot, len(ready))
	_ = runParallel(ctx, len(ready), func(i int) error {
		it := &ready[i]
		snap, err := directorySnapshot(dir, it.entry.Name)
		if err != nil {
			statErrs[i] = err
			return nil
		}
		if !root.matches(snap, it.old.Identity) || (it.entry.Kind != "directory" && (snap.Size != it.old.Size || stamp(snap) != it.old.ModifiedNS)) {
			statErrs[i] = domain.Fail(domain.KindConflict, domain.Failure{Reason: domain.ReasonRestoreSourceChanged, Message: "file identity or content changed; cannot restore"})
			return nil
		}
		if !root.matches(snap, it.entry.Identity) || (it.entry.Kind != "directory" && (snap.Size != it.entry.Size || stamp(snap) != it.entry.ModifiedNS)) {
			statErrs[i] = errChanged
			return nil
		}
		snaps[i] = snap
		return nil
	})
	parentPath := dir.Name()
	verified := make([]readyItem, 0, len(ready))
	for i := range ready {
		if statErrs[i] != nil {
			addFailure(ready[i].old, statErrs[i])
			continue
		}
		it := ready[i]
		snap := snaps[i]
		it.oldrel, _ = l.RelativePath(filepath.Join(parentPath, it.entry.Name))
		it.newrel, _ = l.RelativePath(filepath.Join(parentPath, it.old.Old))
		it.restoreOp = Operation{
			Entry:      it.entry.ID,
			Parent:     it.entry.Parent,
			Old:        it.entry.Name,
			New:        it.old.Old,
			Identity:   it.entry.Identity,
			Size:       snap.Size,
			ModifiedNS: stamp(snap),
			Kind:       it.entry.Kind,
			Source:     "restore",
			Status:     "prepared",
			UndoOf:     it.old.ID,
		}
		verified = append(verified, it)
	}
	if len(verified) == 0 {
		return
	}
	if err := ctx.Err(); err != nil {
		for i := range verified {
			addFailure(verified[i].old, err)
		}
		return
	}

	// From the prepared journal on, the restores and their records finish together.
	l.indexEpoch.Add(1)
	writeCtx, cancel := storage.Detach(ctx)
	defer cancel()
	created := storage.Now()

	// Persist all prepared restore operations in ONE WAL/FULL transaction.
	if err := l.db.Write(writeCtx, func(tx *sql.Tx) error {
		for start := 0; start < len(verified); start += sqlMultiInsertChunk {
			end := min(start+sqlMultiInsertChunk, len(verified))
			sub := verified[start:end]
			query := buildMultiInsertSQL("INSERT INTO operations(entry,parent,old_name,new_name,identity,size,mtime_ns,kind,source,status,undo_of,request_key,created,run,raw_request,raw_response) VALUES", "(?,?,?,?,?,?,?,?,?,'prepared',?,?,?,0,'','')", len(sub)) + " RETURNING id"
			args := make([]any, 0, len(sub)*12)
			for i := range sub {
				o := &sub[i].restoreOp
				args = append(args, o.Entry, o.Parent, o.Old, o.New, o.Identity, o.Size, o.ModifiedNS, o.Kind, o.Source, o.UndoOf, sub[i].requestKey, created)
			}
			rows, err := tx.QueryContext(writeCtx, query, args...)
			if err != nil {
				return err
			}
			ids, err := storage.CollectRows(rows, func(rows *sql.Rows) (int64, error) {
				var id int64
				err := rows.Scan(&id)
				return id, err
			})
			if err != nil {
				return err
			}
			if len(ids) != len(sub) {
				return fmt.Errorf("prepared %d restores, got %d IDs", len(sub), len(ids))
			}
			for i, oid := range ids {
				verified[start+i].restoreOp.ID = oid
				verified[start+i].restoreOp.Created = created
			}
		}
		return nil
	}); err != nil {
		for i := range verified {
			addFailure(verified[i].old, err)
		}
		return
	}

	// Re-verify post-journal leaf identity and execute NoReplaceAt moves.
	// When all source and target names in this chunk are mutually disjoint,
	// execute verification and NoReplaceAt moves concurrently across workers.
	dirFD := int(dir.Fd())
	moved := make([]int, 0, len(verified))
	failedMoves := make([]int, 0)
	disjoint := len(verified) > 16
	if disjoint {
		usedNames := make(map[string]struct{}, len(verified)*2)
		for i := range verified {
			oldKey := strings.ToLower(verified[i].restoreOp.Old)
			newKey := strings.ToLower(verified[i].restoreOp.New)
			if _, exists := usedNames[oldKey]; exists {
				disjoint = false
				break
			}
			usedNames[oldKey] = struct{}{}
			if newKey != oldKey {
				if _, exists := usedNames[newKey]; exists {
					disjoint = false
					break
				}
				usedNames[newKey] = struct{}{}
			}
		}
	}
	if disjoint {
		verifyErrs := make([]error, len(verified))
		_ = runDisjointMoves(writeCtx, len(verified), func(i int) error {
			it := &verified[i]
			if err := root.verifyOperationFile(dir, it.restoreOp.Old, it.restoreOp); err != nil {
				verifyErrs[i] = err
				return err
			}
			if it.restoreOp.New != it.restoreOp.Old {
				if je := rename.NoReplaceAt(dirFD, it.restoreOp.Old, it.restoreOp.New); je != nil {
					it.moveErr = je
				}
			}
			return nil
		})
		for i := range verified {
			if verifyErrs[i] != nil {
				l.broken = verifyErrs[i]
				wrapped := domain.Fail(domain.KindInternal, domain.Failure{Reason: domain.ReasonJournalSourceChanged, Message: "source changed after journaling; restart to review"}).Wrap(verifyErrs[i])
				for j := range verified {
					addFailure(verified[j].old, wrapped)
				}
				return
			}
		}
		for i := range verified {
			if verified[i].moveErr != nil {
				failedMoves = append(failedMoves, i)
			} else {
				moved = append(moved, i)
			}
		}
	} else {
		for i := range verified {
			it := &verified[i]
			if err := root.verifyOperationFile(dir, it.restoreOp.Old, it.restoreOp); err != nil {
				l.broken = err
				wrapped := domain.Fail(domain.KindInternal, domain.Failure{Reason: domain.ReasonJournalSourceChanged, Message: "source changed after journaling; restart to review"}).Wrap(err)
				for j := i; j < len(verified); j++ {
					addFailure(verified[j].old, wrapped)
				}
				return
			}
			if it.restoreOp.New != it.restoreOp.Old {
				if je := rename.NoReplaceAt(dirFD, it.restoreOp.Old, it.restoreOp.New); je != nil {
					it.moveErr = je
					failedMoves = append(failedMoves, i)
					continue
				}
			}
			moved = append(moved, i)
		}
	}

	if len(moved) > 0 {
		if de := dir.Sync(); de != nil {
			l.broken = de
			wrapped := domain.Fail(domain.KindInternal, domain.Failure{Reason: domain.ReasonRenameSyncFailed, Message: "renamed, but syncing the directory failed; restart to review"}).Wrap(de)
			for _, idx := range moved {
				addFailure(verified[idx].old, wrapped)
			}
			for _, idx := range failedMoves {
				addFailure(verified[idx].old, verified[idx].moveErr)
			}
			return
		}
		verifyParent, _, err := l.openDirectory(writeCtx, parent)
		if err != nil {
			l.broken = err
			wrapped := domain.Fail(domain.KindInternal, domain.Failure{Reason: domain.ReasonRenameParentChanged, Message: "renamed, but the parent directory changed; restart to review"}).Wrap(err)
			for _, idx := range moved {
				addFailure(verified[idx].old, wrapped)
			}
			for _, idx := range failedMoves {
				addFailure(verified[idx].old, verified[idx].moveErr)
			}
			return
		}
		_ = verifyParent.Close()
		if err := runParallel(writeCtx, len(moved), func(k int) error {
			it := &verified[moved[k]]
			return root.verifyOperationFile(dir, it.restoreOp.New, it.restoreOp)
		}); err != nil {
			l.broken = err
			wrapped := domain.Fail(domain.KindInternal, domain.Failure{Reason: domain.ReasonRenameResultChanged, Message: "renamed file identity or content changed; restart to review"}).Wrap(err)
			for _, idx := range moved {
				addFailure(verified[idx].old, wrapped)
			}
			for _, idx := range failedMoves {
				addFailure(verified[idx].old, verified[idx].moveErr)
			}
			return
		}
	}

	// Commit all succeeded restores and record any failed NoReplaceAt moves in ONE
	// WAL/FULL transaction, with final identity re-verification before COMMIT.
	now := storage.Now()
	if err := l.db.Write(writeCtx, func(tx *sql.Tx) (err error) {
		if len(failedMoves) > 0 {
			failStmt, err := tx.PrepareContext(writeCtx, "UPDATE operations SET status='failed',error=? WHERE id=?")
			if err != nil {
				return err
			}
			defer func() { err = errors.Join(err, failStmt.Close()) }()
			for _, idx := range failedMoves {
				it := &verified[idx]
				if _, err := failStmt.ExecContext(writeCtx, domain.RecordText(it.moveErr), it.restoreOp.ID); err != nil {
					return err
				}
			}
		}
		if len(moved) > 0 {
			// Set-based and multi-row SQL for all restored entries in this chunk.
			for start := 0; start < len(moved); start += sqlInClauseChunk {
				end := min(start+sqlInClauseChunk, len(moved))
				sub := moved[start:end]
				opArgs := make([]any, len(sub))
				undoArgs := make([]any, 0, len(sub))
				for k, idx := range sub {
					o := &verified[idx].restoreOp
					opArgs[k] = o.ID
					if o.UndoOf != 0 {
						undoArgs = append(undoArgs, o.UndoOf)
					}
				}
				inPlaceholders := sqlPlaceholders(len(sub))
				if _, err := tx.ExecContext(writeCtx, "UPDATE operations SET status='committed' WHERE id IN ("+inPlaceholders+")", opArgs...); err != nil {
					return err
				}
				if len(undoArgs) > 0 {
					if _, err := tx.ExecContext(writeCtx, "UPDATE operations SET undone=1 WHERE id IN ("+sqlPlaceholders(len(undoArgs))+")", undoArgs...); err != nil {
						return err
					}
				}
				if _, err := tx.ExecContext(writeCtx, "UPDATE entries SET name=o.new_name,version=entries.version+1,size=o.size,mtime_ns=o.mtime_ns FROM operations o WHERE entries.id=o.entry AND o.id IN ("+inPlaceholders+")", opArgs...); err != nil {
					return err
				}
				dirArgs := make([]any, 0, len(sub)+1)
				dirArgs = append(dirArgs, parent)
				dirArgs = append(dirArgs, opArgs...)
				if _, err := tx.ExecContext(writeCtx, "UPDATE directory_items SET name=o.new_name FROM operations o WHERE directory_items.dir=? AND directory_items.entry=o.entry AND o.id IN ("+inPlaceholders+")", dirArgs...); err != nil {
					return err
				}
			}
			for start := 0; start < len(moved); start += sqlMultiInsertChunk {
				end := min(start+sqlMultiInsertChunk, len(moved))
				sub := moved[start:end]
				markArgs := make([]any, 0, len(sub)*3)
				markCount := 0
				eventArgs := make([]any, 0, len(sub)*6)
				for _, idx := range sub {
					it := &verified[idx]
					o := &it.restoreOp
					if o.Kind == "file" {
						markArgs = append(markArgs, o.Identity, o.Size, o.ModifiedNS)
						markCount++
					}
					eventArgs = append(eventArgs, o.Source, o.Entry, o.ID, it.oldrel, it.newrel, now)
				}
				if markCount > 0 {
					query := "DELETE FROM marks WHERE (identity,size,mtime_ns) IN (" + buildMultiInsertSQL("VALUES", "(?,?,?)", markCount) + ")"
					if _, err := tx.ExecContext(writeCtx, query, markArgs...); err != nil {
						return err
					}
				}
				evQuery := buildMultiInsertSQL("INSERT INTO events(category,action,entry,operation,run,old_path,new_path,created,raw_request,raw_response) VALUES", "('success',?,?,?,0,?,?,?,'','')", len(sub))
				if _, err := tx.ExecContext(writeCtx, evQuery, eventArgs...); err != nil {
					return err
				}
			}
			verifyDir, verifyRoot, err := l.openDirectoryTx(writeCtx, tx, parent)
			if err != nil {
				return err
			}
			defer func() { err = errors.Join(err, verifyDir.Close()) }()
			if err := runParallel(writeCtx, len(moved), func(k int) error {
				it := &verified[moved[k]]
				return verifyRoot.verifyOperationFile(verifyDir, it.restoreOp.New, it.restoreOp)
			}); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		l.broken = err
		wrapped := domain.Fail(domain.KindInternal, domain.Failure{Reason: domain.ReasonRenameUnconfirmed, Message: "file may be renamed but the result is unconfirmed; restart to recover"}).Wrap(err)
		for _, idx := range moved {
			addFailure(verified[idx].old, wrapped)
		}
		for _, idx := range failedMoves {
			addFailure(verified[idx].old, verified[idx].moveErr)
		}
		return
	}

	out.Restored += len(moved)
	for _, idx := range failedMoves {
		addFailure(verified[idx].old, verified[idx].moveErr)
	}
}
