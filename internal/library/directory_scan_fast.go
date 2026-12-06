package library

import (
	"cmp"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"os"
	"slices"
	"strings"
	"sync"
	"time"

	"golang.org/x/sys/unix"

	"video-rename/internal/domain"
	"video-rename/internal/storage"
)

const (
	memScanLimit        = 65536
	scanWritePageSize   = 4096
	sqlMultiInsertChunk = 100
	sqlInClauseChunk    = 500
)

type memScanBaseline struct {
	scanBaseline
	entries          []Entry
	byName           map[string]int
	hasObsoleteItems bool
	orphans          []scanOrphan
	spilled          bool
}

type scanDirectoryFastOptions struct {
	ID            int64
	Read          func(*os.File, int) ([]os.DirEntry, error)
	Inspect       func(MediaRoot, *os.File, os.DirEntry) (scannedDirectoryEntry, error)
	InlineStat    bool
	Clock         *scanClock
	KnownOrphans  bool
	Orphans       []scanOrphan
	SpillFallback func(context.Context) (ScanDirectoryResult, error)
}

func (l *Library) scanDirectoryFast(ctx context.Context, params scanDirectoryFastOptions) (result ScanDirectoryResult, err error) {
	id, read, inspect, clock := params.ID, params.Read, params.Inspect, params.Clock

	clock.enter(scanLockWait)
	releaseLock, err := l.lockDirectoryScan(ctx, id)
	clock.enter(scanPrepare)
	if err != nil {
		return result, err
	}
	release := sync.OnceFunc(releaseLock)
	defer release()

	l.refreshMu.Lock()
	if l.scanning == nil {
		l.scanning = make(map[int64]bool)
	}
	l.scanning[id] = true
	l.refreshMu.Unlock()

	spilled := false
	defer func() {
		l.refreshMu.Lock()
		delete(l.scanning, id)
		l.refreshMu.Unlock()
		if err != nil && !spilled {
			clock.enter(scanPublish)
			failureCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
			defer cancel()
			if recordErr := l.db.Write(failureCtx, func(tx *sql.Tx) error {
				_, writeErr := tx.ExecContext(failureCtx, "INSERT INTO directory_state(dir,error) VALUES(?,?) ON CONFLICT(dir) DO UPDATE SET error=excluded.error", id, domain.RecordText(err))
				return writeErr
			}); recordErr != nil {
				err = errors.Join(err, fmt.Errorf("record directory %d scan failure: %w", id, recordErr))
			}
		}
	}()

	baseline, err := l.captureScanBaselineMem(ctx, id, params.KnownOrphans, params.Orphans, clock)
	if err != nil {
		return result, err
	}
	if baseline.spilled {
		spilled = true
		release()
		l.refreshMu.Lock()
		delete(l.scanning, id)
		l.refreshMu.Unlock()
		return params.SpillFallback(ctx)
	}

	clock.enter(scanRead)
	root := l.byRootID[baseline.chain[len(baseline.chain)-1].ID]
	pinned, err := openScanDirectory(root, baseline.chain)
	if err != nil {
		return result, err
	}
	defer func() {
		if pinned != nil {
			err = errors.Join(err, pinned.Close())
		}
	}()

	// Pass 1: collect snapshot into memory.
	before1, err := scanDirectorySnapshot(pinned)
	if err != nil {
		return result, err
	}
	snapEntries, snapByName, overflow, err := collectScanPass1Mem(ctx, root, pinned, read, inspect, params.InlineStat, len(baseline.entries), clock)
	if err != nil {
		return result, err
	}
	if overflow {
		spilled = true
		closeErr := pinned.Close()
		pinned = nil
		if closeErr != nil {
			return result, closeErr
		}
		release()
		l.refreshMu.Lock()
		delete(l.scanning, id)
		l.refreshMu.Unlock()
		return params.SpillFallback(ctx)
	}
	after1, err := scanDirectorySnapshot(pinned)
	if err != nil {
		return result, err
	}
	if !before1.Same(after1) {
		return result, scanSnapshotDifference("directory attributes during the first read", before1, after1)
	}
	observed := after1

	// Pass 2: verify every entry directly against Pass 1 in O(1) memory lookup.
	fd, openErr := unix.Openat(int(pinned.Fd()), ".", unix.O_RDONLY|unix.O_DIRECTORY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if openErr != nil {
		return result, openErr
	}
	verifyDir := os.NewFile(uintptr(fd), pinned.Name())
	before2, scanErr := scanDirectorySnapshot(verifyDir)
	if scanErr == nil && !before2.Same(observed) {
		scanErr = scanSnapshotDifference("directory attributes between the two reads", observed, before2)
	}
	if scanErr == nil {
		scanErr = verifyScanPass2Mem(ctx, root, verifyDir, read, inspect, params.InlineStat, snapEntries, snapByName, clock)
	}
	after2, statErr := scanDirectorySnapshot(verifyDir)
	statErr = errors.Join(statErr, verifyDir.Close())
	if scanErr != nil || statErr != nil {
		return result, errors.Join(scanErr, statErr)
	}
	if !before2.Same(after2) {
		return result, scanSnapshotDifference("directory attributes during the second read", before2, after2)
	}
	observed = after2

	// Diff against baseline in memory.
	clock.enter(scanStage)
	matchedBaseline := make([]bool, len(baseline.entries))
	addedIndices := make([]int, 0)
	changedIndices := make([]int, 0)
	dirIndices := make([]int, 0)
	for i := range snapEntries {
		s := &snapEntries[i]
		if s.kind == "file" {
			result.Files++
		} else if s.kind == "directory" {
			dirIndices = append(dirIndices, i)
		}
		if bIdx, ok := baseline.byName[s.name]; ok && baseline.entries[bIdx].Identity == s.identity {
			b := baseline.entries[bIdx]
			s.entry = b.ID
			matchedBaseline[bIdx] = true
			if s.kind != b.Kind || s.size != b.Size || s.mtime != b.ModifiedNS {
				result.Changed++
				changedIndices = append(changedIndices, i)
			}
		} else {
			result.Added++
			addedIndices = append(addedIndices, i)
		}
	}
	removedIDs := make([]int64, 0)
	for i, b := range baseline.entries {
		if !matchedBaseline[i] {
			result.Removed++
			removedIDs = append(removedIDs, b.ID)
		}
	}

	gen := baseline.generation
	rebuild := gen == 0 || baseline.listingIncomplete || result.Added+result.Changed+result.Removed > 0
	marker := fmt.Sprintf("directory-scan:%d:%d", id, time.Now().UnixNano())
	published := false
	if rebuild {
		gen = max(time.Now().UnixNano(), gen+1)
		defer func() {
			if !published {
				clock.enter(scanCleanup)
				cleanupCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
				defer cancel()
				err = errors.Join(err, l.cleanScanStagingMem(cleanupCtx, cleanScanStagingMemOptions{
					ID:        id,
					Gen:       gen,
					Marker:    marker,
					Published: false,
					Orphans:   baseline.orphans,
				}))
			}
		}()
		clock.enter(scanPublish)
		if err = l.buildScanGenerationMem(ctx, buildScanGenerationMemOptions{
			ID:           id,
			Gen:          gen,
			Marker:       marker,
			Items:        snapEntries,
			AddedIndices: addedIndices,
		}); err != nil {
			return result, err
		}
	}

	clock.enter(scanStage)
	if len(dirIndices) > 0 {
		result.Directories = make([]int64, len(dirIndices))
		for i, idx := range dirIndices {
			result.Directories[i] = snapEntries[idx].entry
		}
		slices.Sort(result.Directories)
	}

	// Reopen the frozen ancestor chain and check the directory after staging.
	clock.enter(scanRead)
	dir, err := openScanDirectory(root, baseline.chain)
	if err != nil {
		return result, err
	}
	current, err := scanDirectorySnapshot(dir)
	err = errors.Join(err, dir.Close())
	if err != nil {
		return result, err
	}
	if !current.Same(observed) {
		return result, scanSnapshotDifference("directory attributes before publishing", observed, current)
	}

	clock.enter(scanPublish)
	if err = l.publishDirectoryScanMem(ctx, publishDirectoryScanMemOptions{
		ID:             id,
		Gen:            gen,
		Marker:         marker,
		Baseline:       baseline,
		Items:          snapEntries,
		AddedIndices:   addedIndices,
		ChangedIndices: changedIndices,
		RemovedIDs:     removedIDs,
		Rebuild:        rebuild,
		Clock:          clock,
	}); err != nil {
		return result, err
	}
	published = true

	if !rebuild && !baseline.hasObsoleteItems && len(baseline.orphans) == 0 {
		return result, nil
	}
	clock.enter(scanCleanup)
	return result, l.cleanScanStagingMem(ctx, cleanScanStagingMemOptions{
		ID:        id,
		Gen:       gen,
		Marker:    marker,
		Published: true,
		Orphans:   baseline.orphans,
	})
}

func (l *Library) captureScanBaselineMem(ctx context.Context, id int64, knownOrphans bool, orphans []scanOrphan, clock *scanClock) (baseline memScanBaseline, err error) {
	clock.enter(scanLockWait)
	if err = l.rlockScan(ctx); err != nil {
		return baseline, err
	}
	clock.enter(scanPrepare)
	if l.broken != nil {
		err = errHalted.Wrap(l.broken)
	}
	baseline.epoch = l.indexEpoch.Load()
	l.mu.RUnlock()
	if err != nil {
		return baseline, err
	}
	baseline.orphans = orphans

	return storage.ReadValue(ctx, l.db, func(tx *sql.Tx) (_ memScanBaseline, err error) {
		pending, err := readPendingOperations(ctx, tx)
		if err != nil {
			return baseline, err
		}
		if err = pending.check(ctx, tx, id); err != nil {
			return baseline, err
		}
		seen := make(map[int64]bool, 8)
		for ancestor := id; ; {
			if ancestor <= 0 || seen[ancestor] || len(baseline.chain) > 1024 {
				return baseline, errBadHierarchy
			}
			seen[ancestor] = true
			var e Entry
			if err = tx.QueryRowContext(ctx, `SELECT id,parent,name,kind,identity,size,mtime_ns,version FROM entries WHERE id=? AND present=1`, ancestor).Scan(&e.ID, &e.Parent, &e.Name, &e.Kind, &e.Identity, &e.Size, &e.ModifiedNS, &e.Version); err != nil {
				return baseline, err
			}
			if e.Kind != "directory" {
				return baseline, errNotDirectory
			}
			baseline.chain = append(baseline.chain, e)
			if _, ok := l.byRootID[ancestor]; ok {
				break
			}
			ancestor = e.Parent
		}
		var listed int
		if err = tx.QueryRowContext(ctx, `SELECT s.generation,
		 (SELECT count(*) FROM directory_items i WHERE i.dir=s.dir AND i.generation=s.generation),
		 EXISTS(SELECT 1 FROM directory_items i WHERE i.dir=s.dir AND i.generation<>s.generation)
		 FROM directory_state s WHERE s.dir=?`, id).Scan(&baseline.generation, &listed, &baseline.hasObsoleteItems); err != nil {
			if !errors.Is(err, sql.ErrNoRows) {
				return baseline, err
			}
			if err = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM directory_items WHERE dir=?)`, id).Scan(&baseline.hasObsoleteItems); err != nil {
				return baseline, err
			}
		}
		if !knownOrphans {
			var hasOrphan bool
			if err = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM entries WHERE parent=? AND present=0 AND observed GLOB 'directory-scan:*')`, id).Scan(&hasOrphan); err != nil {
				return baseline, err
			}
			if hasOrphan {
				rows, err := tx.QueryContext(ctx, `SELECT e.id,e.parent,e.observed FROM entries e
				 WHERE e.parent=? AND e.present=0 AND e.observed GLOB 'directory-scan:*'
				 AND NOT EXISTS(SELECT 1 FROM directory_items i WHERE i.dir=e.parent AND i.entry=e.id)`, id)
				if err != nil {
					return baseline, err
				}
				baseline.orphans, err = storage.CollectRows(rows, func(rows *sql.Rows) (scanOrphan, error) {
					var item scanOrphan
					err := rows.Scan(&item.entry, &item.parent, &item.observed)
					return item, err
				})
				if err != nil {
					return baseline, err
				}
			}
		}
		rows, err := tx.QueryContext(ctx, "SELECT id,name,kind,identity,size,mtime_ns,version FROM entries WHERE parent=? AND present=1 ORDER BY id", id)
		if err != nil {
			return baseline, err
		}
		defer func() { err = errors.Join(err, rows.Close()) }()
		initialCap := min(max(listed, 16), memScanLimit)
		baseline.entries = make([]Entry, 0, initialCap)
		baseline.byName = make(map[string]int, initialCap)
		for rows.Next() {
			if len(baseline.entries) >= memScanLimit {
				baseline.spilled = true
				return baseline, nil
			}
			var e Entry
			if err = rows.Scan(&e.ID, &e.Name, &e.Kind, &e.Identity, &e.Size, &e.ModifiedNS, &e.Version); err != nil {
				return baseline, err
			}
			baseline.byName[e.Name] = len(baseline.entries)
			baseline.entries = append(baseline.entries, e)
		}
		if err = rows.Err(); err != nil {
			return baseline, err
		}
		baseline.listingIncomplete = listed != len(baseline.entries)
		return baseline, nil
	})
}

func collectScanPass1Mem(ctx context.Context, root MediaRoot, dir *os.File, read func(*os.File, int) ([]os.DirEntry, error), inspect func(MediaRoot, *os.File, os.DirEntry) (scannedDirectoryEntry, error), inlineStat bool, hint int, clock *scanClock) ([]stagedScanItem, map[string]int, bool, error) {
	clock.enter(scanRead)
	capHint := min(max(hint, 16), memScanLimit)
	items := make([]stagedScanItem, 0, capHint)
	byName := make(map[string]int, capHint)
	for {
		if err := ctx.Err(); err != nil {
			return nil, nil, false, err
		}
		batch, readErr := read(dir, refreshPageSize)
		if len(batch) > 0 {
			if len(items)+len(batch) > memScanLimit {
				return nil, nil, true, nil
			}
			var scanned []scannedDirectoryEntry
			var err error
			if inlineStat {
				scanned = make([]scannedDirectoryEntry, len(batch))
				for i, de := range batch {
					if err = ctx.Err(); err != nil {
						return nil, nil, false, err
					}
					scanned[i], err = inspect(root, dir, de)
					if err != nil {
						return nil, nil, false, err
					}
				}
			} else {
				scanned, err = readDirectoryMetadata(ctx, batch, func(de os.DirEntry) (scannedDirectoryEntry, error) {
					return inspect(root, dir, de)
				})
				if err != nil {
					return nil, nil, false, err
				}
			}
			clock.enter(scanStage)
			for _, item := range scanned {
				if _, dup := byName[item.name]; dup {
					return nil, nil, false, fmt.Errorf("duplicate directory entry %q", item.name)
				}
				byName[item.name] = len(items)
				items = append(items, stagedScanItem{scannedDirectoryEntry: item})
			}
			clock.enter(scanRead)
		}
		if errors.Is(readErr, io.EOF) {
			return items, byName, false, nil
		}
		if readErr != nil {
			return nil, nil, false, readErr
		}
	}
}

func verifyScanPass2Mem(ctx context.Context, root MediaRoot, dir *os.File, read func(*os.File, int) ([]os.DirEntry, error), inspect func(MediaRoot, *os.File, os.DirEntry) (scannedDirectoryEntry, error), inlineStat bool, snap []stagedScanItem, byName map[string]int, clock *scanClock) error {
	clock.enter(scanRead)
	seen := make([]bool, len(snap))
	seenCount := 0
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		batch, readErr := read(dir, refreshPageSize)
		if len(batch) > 0 {
			var scanned []scannedDirectoryEntry
			var err error
			if inlineStat {
				scanned = make([]scannedDirectoryEntry, len(batch))
				for i, de := range batch {
					if err = ctx.Err(); err != nil {
						return err
					}
					scanned[i], err = inspect(root, dir, de)
					if err != nil {
						return err
					}
				}
			} else {
				scanned, err = readDirectoryMetadata(ctx, batch, func(de os.DirEntry) (scannedDirectoryEntry, error) {
					return inspect(root, dir, de)
				})
				if err != nil {
					return err
				}
			}
			clock.enter(scanStage)
			for _, item := range scanned {
				idx, ok := byName[item.name]
				if !ok {
					return ErrDirectoryScanChanged.Wrap(fmt.Errorf("entry read twice: %q; first: missing; second: kind=%s, identity=%s, size=%d, mtime_ns=%d",
						item.name, item.kind, item.identity, item.size, item.mtime))
				}
				if seen[idx] {
					return fmt.Errorf("duplicate directory entry %q", item.name)
				}
				first := snap[idx].scannedDirectoryEntry
				if first.kind != item.kind || first.identity != item.identity || first.size != item.size || first.mtime != item.mtime {
					return ErrDirectoryScanChanged.Wrap(fmt.Errorf("entry read twice: %q; first: kind=%s, identity=%s, size=%d, mtime_ns=%d; second: kind=%s, identity=%s, size=%d, mtime_ns=%d",
						item.name, first.kind, first.identity, first.size, first.mtime, item.kind, item.identity, item.size, item.mtime))
				}
				seen[idx] = true
				seenCount++
			}
			clock.enter(scanRead)
		}
		if errors.Is(readErr, io.EOF) {
			break
		}
		if readErr != nil {
			return readErr
		}
	}
	if seenCount != len(snap) {
		for i, ok := range seen {
			if !ok {
				first := snap[i].scannedDirectoryEntry
				return ErrDirectoryScanChanged.Wrap(fmt.Errorf("entry read twice: %q; first: kind=%s, identity=%s, size=%d, mtime_ns=%d; second: missing",
					first.name, first.kind, first.identity, first.size, first.mtime))
			}
		}
	}
	return nil
}

type buildScanGenerationMemOptions struct {
	ID           int64
	Gen          int64
	Marker       string
	Items        []stagedScanItem
	AddedIndices []int
}

func (l *Library) buildScanGenerationMem(ctx context.Context, params buildScanGenerationMemOptions) error {
	id, gen, marker, items, addedIndices := params.ID, params.Gen, params.Marker, params.Items, params.AddedIndices

	// Preserve lexical name order for newly allocated entry IDs.
	if len(addedIndices) > 1 {
		slices.SortFunc(addedIndices, func(a, b int) int {
			return cmp.Compare(items[a].name, items[b].name)
		})
	}

	// For directories within one page, stage new entries and directory_items
	// in a single WAL/FULL write transaction to halve fsync overhead.
	if len(items) <= scanWritePageSize {
		return l.db.Write(ctx, func(tx *sql.Tx) error {
			if err := insertStagedEntriesTx(ctx, tx, id, marker, items, addedIndices); err != nil {
				return err
			}
			return insertStagedDirectoryItemsTx(ctx, tx, id, gen, items)
		})
	}

	// Stage newly discovered entries first in bounded pages using multi-row INSERT RETURNING id.
	for start := 0; start < len(addedIndices); start += scanWritePageSize {
		end := min(start+scanWritePageSize, len(addedIndices))
		page := addedIndices[start:end]
		if err := l.db.Write(ctx, func(tx *sql.Tx) error {
			return insertStagedEntriesTx(ctx, tx, id, marker, items, page)
		}); err != nil {
			return err
		}
	}

	// Stage directory_items rows in bounded pages using multi-row INSERT.
	for start := 0; start < len(items); start += scanWritePageSize {
		end := min(start+scanWritePageSize, len(items))
		page := items[start:end]
		if err := l.db.Write(ctx, func(tx *sql.Tx) error {
			return insertStagedDirectoryItemsTx(ctx, tx, id, gen, page)
		}); err != nil {
			return err
		}
	}
	return nil
}

func insertStagedEntriesTx(ctx context.Context, tx *sql.Tx, id int64, marker string, items []stagedScanItem, page []int) error {
	for cStart := 0; cStart < len(page); cStart += sqlMultiInsertChunk {
		cEnd := min(cStart+sqlMultiInsertChunk, len(page))
		chunk := page[cStart:cEnd]
		query := buildMultiInsertSQL("INSERT INTO entries(parent,name,kind,identity,size,mtime_ns,present,observed) VALUES", "(?,?,?,?,?,?,0,?)", len(chunk)) + " RETURNING id"
		args := make([]any, 0, len(chunk)*7)
		for _, idx := range chunk {
			it := &items[idx]
			args = append(args, id, it.name, it.kind, it.identity, it.size, it.mtime, marker)
		}
		rows, err := tx.QueryContext(ctx, query, args...)
		if err != nil {
			return err
		}
		ids, err := storage.CollectRows(rows, func(rows *sql.Rows) (int64, error) {
			var eid int64
			err := rows.Scan(&eid)
			return eid, err
		})
		if err != nil {
			return err
		}
		if len(ids) != len(chunk) {
			return fmt.Errorf("staged %d entries, got %d IDs", len(chunk), len(ids))
		}
		for j, idx := range chunk {
			items[idx].entry = ids[j]
		}
	}
	return nil
}

func insertStagedDirectoryItemsTx(ctx context.Context, tx *sql.Tx, id, gen int64, page []stagedScanItem) error {
	for cStart := 0; cStart < len(page); cStart += sqlMultiInsertChunk {
		cEnd := min(cStart+sqlMultiInsertChunk, len(page))
		chunk := page[cStart:cEnd]
		query := buildMultiInsertSQL("INSERT INTO directory_items VALUES", "(?,?,?,?,?,?,?)", len(chunk))
		args := make([]any, 0, len(chunk)*7)
		for i := range chunk {
			it := &chunk[i]
			args = append(args, id, gen, it.entry, it.name, it.kind, it.size, it.mtime)
		}
		if _, err := tx.ExecContext(ctx, query, args...); err != nil {
			return err
		}
	}
	return nil
}

type publishDirectoryScanMemOptions struct {
	ID             int64
	Gen            int64
	Marker         string
	Baseline       memScanBaseline
	Items          []stagedScanItem
	AddedIndices   []int
	ChangedIndices []int
	RemovedIDs     []int64
	Rebuild        bool
	Clock          *scanClock
}

func (l *Library) publishDirectoryScanMem(ctx context.Context, params publishDirectoryScanMemOptions) error {
	id, gen, marker, baseline, items := params.ID, params.Gen, params.Marker, params.Baseline, params.Items
	addedIndices, changedIndices, removedIDs, rebuild := params.AddedIndices, params.ChangedIndices, params.RemovedIDs, params.Rebuild

	params.Clock.enter(scanLockWait)
	if err := l.rlockScan(ctx); err != nil {
		return err
	}
	params.Clock.enter(scanPublish)
	defer l.mu.RUnlock()
	if l.broken != nil {
		return errHalted.Wrap(l.broken)
	}
	err := l.db.Write(ctx, func(tx *sql.Tx) (err error) {
		pending, err := readPendingOperations(ctx, tx)
		if err != nil {
			return err
		}
		if err = pending.check(ctx, tx, id); err != nil {
			return err
		}
		var generation int64
		if err = tx.QueryRowContext(ctx, "SELECT generation FROM directory_state WHERE dir=?", id).Scan(&generation); err != nil && !errors.Is(err, sql.ErrNoRows) {
			return err
		}
		if generation != baseline.generation {
			return ErrDirectoryScanChanged.Wrap(fmt.Errorf("directory index generation %d -> %d", baseline.generation, generation))
		}
		if l.indexEpoch.Load() != baseline.epoch {
			if err = validateScanBaselineMem(ctx, tx, id, baseline); err != nil {
				return err
			}
		}
		now := storage.Now()
		if rebuild {
			for start := 0; start < len(removedIDs); start += sqlInClauseChunk {
				end := min(start+sqlInClauseChunk, len(removedIDs))
				chunk := removedIDs[start:end]
				args := make([]any, len(chunk))
				for i, rid := range chunk {
					args[i] = rid
				}
				if _, err = tx.ExecContext(ctx, "UPDATE entries SET present=0 WHERE id IN ("+sqlPlaceholders(len(chunk))+")", args...); err != nil {
					return err
				}
			}
			for start := 0; start < len(addedIndices); start += sqlInClauseChunk {
				end := min(start+sqlInClauseChunk, len(addedIndices))
				chunk := addedIndices[start:end]
				args := make([]any, 0, len(chunk)+3)
				args = append(args, now)
				for _, idx := range chunk {
					args = append(args, items[idx].entry)
				}
				args = append(args, id, marker)
				if _, err = tx.ExecContext(ctx, "UPDATE entries SET present=1,observed=? WHERE id IN ("+sqlPlaceholders(len(chunk))+") AND parent=? AND observed=? AND present=0", args...); err != nil {
					return err
				}
			}
			if len(changedIndices) > 0 {
				var stmt *sql.Stmt
				stmt, err = tx.PrepareContext(ctx, `UPDATE entries SET
				 version=version+CASE WHEN kind<>? OR (kind<>'directory' AND (size<>? OR mtime_ns<>?)) THEN 1 ELSE 0 END,
				 kind=?,size=?,mtime_ns=?,observed=? WHERE id=?`)
				if err != nil {
					return err
				}
				defer func() { err = errors.Join(err, stmt.Close()) }()
				for _, idx := range changedIndices {
					s := &items[idx]
					if _, err = stmt.ExecContext(ctx, s.kind, s.size, s.mtime, s.kind, s.size, s.mtime, now, s.entry); err != nil {
						return err
					}
				}
			}
		}
		if _, err = tx.ExecContext(ctx, `INSERT INTO directory_state(dir,generation,refreshed,error) VALUES(?,?,?,'')
		 ON CONFLICT(dir) DO UPDATE SET generation=excluded.generation,refreshed=excluded.refreshed,error=''`, id, gen, now); err != nil {
			return err
		}
		if rebuild {
			l.indexEpoch.Add(1)
		}
		return nil
	})
	return err
}

func validateScanBaselineMem(ctx context.Context, tx *sql.Tx, id int64, baseline memScanBaseline) error {
	for _, e := range baseline.chain {
		var matches bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM entries
		 WHERE id=? AND parent=? AND name=? AND kind=? AND identity=? AND present=1)`,
			e.ID, e.Parent, e.Name, e.Kind, e.Identity).Scan(&matches); err != nil {
			return err
		}
		if !matches {
			return ErrDirectoryScanChanged.Wrap(fmt.Errorf("indexed path check: directory ID=%d, name=%q, parent ID=%d, identity=%s no longer match",
				e.ID, e.Name, e.Parent, e.Identity))
		}
	}
	rows, err := tx.QueryContext(ctx, "SELECT id,name,kind,identity,size,mtime_ns,version FROM entries WHERE parent=? AND present=1", id)
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, rows.Close()) }()
	byID := make(map[int64]Entry, len(baseline.entries))
	for _, b := range baseline.entries {
		byID[b.ID] = b
	}
	seenCount := 0
	for rows.Next() {
		var cur Entry
		if err = rows.Scan(&cur.ID, &cur.Name, &cur.Kind, &cur.Identity, &cur.Size, &cur.ModifiedNS, &cur.Version); err != nil {
			return err
		}
		b, ok := byID[cur.ID]
		if !ok {
			return ErrDirectoryScanChanged.Wrap(fmt.Errorf("directory index baseline: entry ID=%d; first: name=%q, version=%d, missing; before publishing: name=%q, version=%d, kind=%s, identity=%s, size=%d, mtime_ns=%d",
				cur.ID, "", 0, cur.Name, cur.Version, cur.Kind, cur.Identity, cur.Size, cur.ModifiedNS))
		}
		if b.Name != cur.Name || b.Kind != cur.Kind || b.Identity != cur.Identity || b.Size != cur.Size || b.ModifiedNS != cur.ModifiedNS || b.Version != cur.Version {
			return ErrDirectoryScanChanged.Wrap(fmt.Errorf("directory index baseline: entry ID=%d; first: name=%q, version=%d, kind=%s, identity=%s, size=%d, mtime_ns=%d; before publishing: name=%q, version=%d, kind=%s, identity=%s, size=%d, mtime_ns=%d",
				cur.ID, b.Name, b.Version, b.Kind, b.Identity, b.Size, b.ModifiedNS, cur.Name, cur.Version, cur.Kind, cur.Identity, cur.Size, cur.ModifiedNS))
		}
		delete(byID, cur.ID)
		seenCount++
	}
	if err = rows.Err(); err != nil {
		return err
	}
	if seenCount != len(baseline.entries) {
		for _, b := range baseline.entries {
			if _, missing := byID[b.ID]; missing {
				return ErrDirectoryScanChanged.Wrap(fmt.Errorf("directory index baseline: entry ID=%d; first: name=%q, version=%d, kind=%s, identity=%s, size=%d, mtime_ns=%d; before publishing: name=%q, version=%d, missing",
					b.ID, b.Name, b.Version, b.Kind, b.Identity, b.Size, b.ModifiedNS, "", 0))
			}
		}
	}
	return nil
}

type cleanScanStagingMemOptions struct {
	ID        int64
	Gen       int64
	Marker    string
	Published bool
	Orphans   []scanOrphan
}

func (l *Library) cleanScanStagingMem(ctx context.Context, params cleanScanStagingMemOptions) error {
	id, gen, marker, published, orphans := params.ID, params.Gen, params.Marker, params.Published, params.Orphans
	for {
		count, err := l.cleanScanGenerationPageFast(ctx, cleanScanGenerationPageOptions{ID: id, Gen: gen, Marker: marker, Published: published})
		if err != nil {
			return fmt.Errorf("clean directory %d scan generation: %w", id, err)
		}
		if count == 0 {
			break
		}
	}
	for start := 0; start < len(orphans); start += scanWritePageSize {
		end := min(start+scanWritePageSize, len(orphans))
		chunk := orphans[start:end]
		if err := l.db.Write(ctx, func(tx *sql.Tx) error {
			return deleteCapturedScanOrphans(ctx, deleteCapturedScanOrphansOptions{Tx: tx, ID: id, Marker: marker, Published: published, Orphans: chunk})
		}); err != nil {
			return fmt.Errorf("clean directory %d scan orphan candidates: %w", id, err)
		}
	}
	return nil
}

func (l *Library) cleanScanGenerationPageFast(ctx context.Context, params cleanScanGenerationPageOptions) (int, error) {
	id, gen, marker, published := params.ID, params.Gen, params.Marker, params.Published
	comparison := "="
	if published {
		comparison = "<>"
	}
	return storage.WriteValue(ctx, l.db, func(tx *sql.Tx) (_ int, err error) {
		rows, err := tx.QueryContext(ctx, "SELECT rowid,entry FROM directory_items WHERE dir=? AND generation"+comparison+"? AND generation<>COALESCE((SELECT generation FROM directory_state WHERE dir=?),0) LIMIT ?", id, gen, id, scanWritePageSize)
		if err != nil {
			return 0, err
		}
		var rowIDs, entries []int64
		for rows.Next() {
			var row, entry int64
			if err = rows.Scan(&row, &entry); err != nil {
				break
			}
			rowIDs = append(rowIDs, row)
			entries = append(entries, entry)
		}
		if err == nil {
			err = rows.Err()
		}
		err = errors.Join(err, rows.Close())
		if err != nil || len(rowIDs) == 0 {
			return 0, err
		}
		for start := 0; start < len(rowIDs); start += sqlInClauseChunk {
			end := min(start+sqlInClauseChunk, len(rowIDs))
			args := make([]any, end-start)
			for i, r := range rowIDs[start:end] {
				args[i] = r
			}
			if _, err = tx.ExecContext(ctx, "DELETE FROM directory_items WHERE rowid IN ("+sqlPlaceholders(len(args))+")", args...); err != nil {
				return 0, err
			}
		}
		filter, value := "observed=?", marker
		if published {
			filter, value = "observed LIKE ?", "directory-scan:%"
		}
		for start := 0; start < len(entries); start += sqlInClauseChunk {
			end := min(start+sqlInClauseChunk, len(entries))
			args := make([]any, 0, end-start+2)
			for _, e := range entries[start:end] {
				args = append(args, e)
			}
			args = append(args, id, value)
			if _, err = tx.ExecContext(ctx, "DELETE FROM entries WHERE id IN ("+sqlPlaceholders(end-start)+") AND parent=? AND present=0 AND "+filter+" AND NOT EXISTS(SELECT 1 FROM directory_items i WHERE i.dir=entries.parent AND i.entry=entries.id)", args...); err != nil {
				return 0, err
			}
		}
		return len(rowIDs), nil
	})
}

func buildMultiInsertSQL(prefix, tuple string, count int) string {
	var b strings.Builder
	b.Grow(len(prefix) + 1 + count*(len(tuple)+1))
	b.WriteString(prefix)
	b.WriteByte(' ')
	for i := range count {
		if i > 0 {
			b.WriteByte(',')
		}
		b.WriteString(tuple)
	}
	return b.String()
}

func sqlPlaceholders(count int) string {
	if count <= 0 {
		return ""
	}
	var b strings.Builder
	b.Grow(count*2 - 1)
	for i := range count {
		if i > 0 {
			b.WriteByte(',')
		}
		b.WriteByte('?')
	}
	return b.String()
}
