package library

import (
	"context"
	"database/sql"
	"errors"
	"strconv"
	"sync"
	"time"

	"video-rename/internal/domain"
	"video-rename/internal/storage"
)

// MarkFailure reports an entry whose mark could not be changed.
type MarkFailure struct {
	ID    int64         `json:"id"`
	Name  string        `json:"name"`
	Error domain.Record `json:"error"`
}

// MarkResult reports the outcome of changing marks.
type MarkResult struct {
	Changed     int64         `json:"changed"`
	Unchanged   int64         `json:"unchanged"`
	Failed      int           `json:"failed"`
	Failures    []MarkFailure `json:"failures"`
	Interrupted bool          `json:"interrupted"`
}

const (
	markBatchSize       = 128
	markChildPageSize   = 4096
	markDirectoryWave   = 128
	markCoalesceBatches = 64
	markSQLChunkSize    = 100
)

// SetProcessed walks current disk contents, not just previously indexed children.
// Bounded batches are committed independently; failure details expose partial success.
func (l *Library) SetProcessed(ctx context.Context, ids []int64, marked bool) MarkResult {
	return l.SetProcessedWithProgress(ctx, ids, marked, nil)
}

// SetProcessedWithProgress reports committed counts while walking the targets.
// The callback runs synchronously and must not mutate the result's failure slice.
func (l *Library) SetProcessedWithProgress(ctx context.Context, ids []int64, marked bool, progress func(MarkResult)) (result MarkResult) {
	w := &markWalk{l: l, marked: marked, progress: progress, result: MarkResult{Failures: []MarkFailure{}}, seen: map[int64]bool{}, pending: make([]int64, 0, markBatchSize)}
	started := time.Now()
	defer func() {
		w.closeScanner()
		// Cancellation can happen between pages or targets, without a failed file.
		// Never present that partial traversal as a completed operation.
		w.result.Interrupted = ctx.Err() != nil
		w.report()
		result = w.result
		w.logFinished(len(ids), time.Since(started))
	}()
	for _, id := range ids {
		if w.seen[id] {
			continue
		}
		var e Entry
		err := l.db.View(ctx, func(tx *sql.Tx) error {
			return tx.QueryRowContext(ctx, "SELECT id,parent,name,kind FROM entries WHERE id=? AND present=1", id).Scan(&e.ID, &e.Parent, &e.Name, &e.Kind)
		})
		if err != nil {
			w.seen[id] = true
			w.fail(ctx, id, err)
		} else {
			w.walk(ctx, e)
		}
		if ctx.Err() != nil {
			break
		}
	}
	w.flush(ctx)
	return w.result
}

// markWalk is one SetProcessed traversal. Media files collect into batches of
// markBatchSize; each batch commits before its counts become visible.
// timingMu protects timing during parallel directory refresh waves.
type markWalk struct {
	l        *Library
	marked   bool
	progress func(MarkResult)
	result   MarkResult
	seen     map[int64]bool
	pending  []int64
	// scanner reuses one staging database for every refreshed directory.
	// It is created on the first directory, so file-only targets skip it.
	scanner  *DirectoryScanner
	timingMu sync.Mutex
	timing   markTiming
}

// markTiming accumulates where a traversal spends its time. It feeds only the
// mark_finished log, so production runs show whether directory refresh,
// per-file validation or the writer dominates.
type markTiming struct {
	directories int
	batches     int
	refresh     time.Duration
	lockWait    time.Duration
	validate    time.Duration
	write       time.Duration
	scan        directoryScanTiming
	busy        time.Duration
	query       time.Duration
	fileRead    time.Duration
}

func (w *markWalk) logFinished(targets int, elapsed time.Duration) {
	w.l.logger.Info("mark_finished",
		"marked", w.marked,
		"targets", targets,
		"changed", w.result.Changed,
		"unchanged", w.result.Unchanged,
		"failed", w.result.Failed,
		"interrupted", w.result.Interrupted,
		"directories", w.timing.directories,
		"batches", w.timing.batches,
		"duration_ms", elapsed.Milliseconds(),
		"refresh_duration_ms", w.timing.refresh.Milliseconds(),
		"lock_wait_duration_ms", w.timing.lockWait.Milliseconds(),
		"validate_duration_ms", w.timing.validate.Milliseconds(),
		"write_duration_ms", w.timing.write.Milliseconds(),
		"refresh_prepare_duration_ms", w.timing.scan[scanPrepare].Milliseconds(),
		"refresh_read_duration_ms", w.timing.scan[scanRead].Milliseconds(),
		"refresh_stage_duration_ms", w.timing.scan[scanStage].Milliseconds(),
		"refresh_publish_duration_ms", w.timing.scan[scanPublish].Milliseconds(),
		"refresh_cleanup_duration_ms", w.timing.scan[scanCleanup].Milliseconds(),
		"refresh_lock_wait_duration_ms", w.timing.scan[scanLockWait].Milliseconds(),
		"validate_busy_duration_ms", w.timing.busy.Milliseconds(),
		"validate_query_duration_ms", w.timing.query.Milliseconds(),
		"validate_read_duration_ms", w.timing.fileRead.Milliseconds(),
	)
}

func (w *markWalk) ensureScanner(ctx context.Context) error {
	if w.scanner != nil {
		return nil
	}
	scanner, err := w.l.NewDirectoryScanner(ctx)
	if err != nil {
		return err
	}
	w.scanner = scanner
	return nil
}

// refresh rescans directory id through the traversal's shared scanner.
func (w *markWalk) refresh(ctx context.Context, id int64) error {
	if err := w.ensureScanner(ctx); err != nil {
		return err
	}
	var local directoryScanTiming
	started := time.Now()
	_, err := w.scanner.scanDirectory(ctx, id, &local)
	elapsed := time.Since(started)
	w.timingMu.Lock()
	w.timing.refresh += elapsed
	w.timing.directories++
	for i := range local {
		w.timing.scan[i] += local[i]
	}
	w.timingMu.Unlock()
	return err
}

// closeScanner removes the shared staging database. Every mark is already
// committed in the main database, so a cleanup failure is logged rather than
// reported as a failed file.
func (w *markWalk) closeScanner() {
	if w.scanner == nil {
		return
	}
	if err := w.scanner.Close(); err != nil {
		w.l.logger.Error("mark_scanner_close_failed", "error", err)
	}
	w.scanner = nil
}

func (w *markWalk) report() {
	if w.progress != nil {
		w.progress(w.result)
	}
}

func (w *markWalk) addFailure(ctx context.Context, id int64, err error) {
	w.result.Failed++
	if len(w.result.Failures) < 100 {
		w.result.Failures = append(w.result.Failures, MarkFailure{id, w.l.DisplayPath(ctx, id), domain.RecordOf(err)})
	}
}

func (w *markWalk) fail(ctx context.Context, id int64, err error) {
	w.addFailure(ctx, id, err)
	w.report()
}

func (w *markWalk) applyCommittedResults(ctx context.Context, files []fileMarkResult) {
	for _, file := range files {
		if file.err != nil {
			w.addFailure(ctx, file.id, file.err)
		} else if file.changed > 0 {
			w.result.Changed += file.changed
		} else {
			w.result.Unchanged++
		}
	}
}

func (w *markWalk) flush(ctx context.Context) {
	if len(w.pending) == 0 {
		return
	}
	files := w.l.setFilesProcessed(ctx, setFilesProcessedOptions{IDs: w.pending, Marked: w.marked, Timing: &w.timing})
	w.pending = w.pending[:0]
	// The whole batch is durable before exposing any of its counts.
	w.applyCommittedResults(ctx, files)
	w.report()
}

func (w *markWalk) walk(ctx context.Context, e Entry) {
	if w.seen[e.ID] {
		return
	}
	w.seen[e.ID] = true
	if err := ctx.Err(); err != nil {
		w.fail(ctx, e.ID, err)
		return
	}
	if isMarkableFile(e) {
		w.pending = append(w.pending, e.ID)
		if len(w.pending) == markBatchSize {
			w.flush(ctx)
		}
		return
	}
	if e.Kind == "directory" {
		w.walkDirectory(ctx, e)
	}
}

// walkDirectory refreshes a directory from disk, marks its direct files, and
// traverses nested directories in parallel waves when multiple subdirectories exist.
func (w *markWalk) walkDirectory(ctx context.Context, e Entry) {
	// Do not keep a partial batch waiting through another directory scan.
	w.flush(ctx)
	if ctx.Err() != nil {
		return
	}
	if err := w.refresh(ctx, e.ID); err != nil {
		w.fail(ctx, e.ID, err)
		return
	}
	var subdirs []Entry
	var pendingGroups [][]int64
	flushDirGroups := func() {
		if len(w.pending) > 0 {
			group := make([]int64, len(w.pending))
			copy(group, w.pending)
			pendingGroups = append(pendingGroups, group)
			w.pending = w.pending[:0]
		}
		if len(pendingGroups) == 0 {
			return
		}
		results := w.l.setFileGroupsProcessed(ctx, pendingGroups, w.marked, &w.timing)
		pendingGroups = pendingGroups[:0]
		w.applyCommittedResults(ctx, results)
		w.report()
	}
	var after int64
	for ctx.Err() == nil {
		children, err := w.childPage(ctx, e.ID, after)
		if err != nil {
			flushDirGroups()
			w.fail(ctx, e.ID, err)
			return
		}
		if len(children) == 0 {
			if w.progress == nil {
				flushDirGroups()
			} else {
				w.flush(ctx)
			}
			break
		}
		for _, child := range children {
			after = child.ID
			if w.seen[child.ID] {
				continue
			}
			if child.Kind == "directory" {
				w.seen[child.ID] = true
				subdirs = append(subdirs, child)
				continue
			}
			if w.progress != nil {
				w.walk(ctx, child)
				if ctx.Err() != nil {
					return
				}
				continue
			}
			w.seen[child.ID] = true
			if isMarkableFile(child) {
				w.pending = append(w.pending, child.ID)
				if len(w.pending) == markBatchSize {
					group := make([]int64, len(w.pending))
					copy(group, w.pending)
					pendingGroups = append(pendingGroups, group)
					w.pending = w.pending[:0]
					if len(pendingGroups) >= markCoalesceBatches {
						flushDirGroups()
						if ctx.Err() != nil {
							return
						}
					}
				}
			}
		}
	}
	if ctx.Err() != nil || len(subdirs) == 0 {
		return
	}
	if len(subdirs) == 1 {
		w.walkDirectory(ctx, subdirs[0])
		return
	}
	w.walkSubdirectoryWaves(ctx, subdirs)
}

type scannedMarkDir struct {
	dir     Entry
	files   []Entry
	subdirs []Entry
	err     error
}

// walkSubdirectoryWaves scans sibling directories concurrently in bounded waves
// and commits their mark batches in coalesced groups so WAL/FULL fsyncs are
// shared across directories without relaxing per-file disk validation.
func (w *markWalk) walkSubdirectoryWaves(ctx context.Context, current []Entry) {
	if err := w.ensureScanner(ctx); err != nil {
		for _, dir := range current {
			w.fail(ctx, dir.ID, err)
		}
		return
	}
	for len(current) > 0 && ctx.Err() == nil {
		var nextLevel []Entry
		for start := 0; start < len(current) && ctx.Err() == nil; start += markDirectoryWave {
			end := min(start+markDirectoryWave, len(current))
			wave := current[start:end]
			scanned := make([]scannedMarkDir, len(wave))
			_ = runParallel(ctx, len(wave), func(i int) error {
				dir := wave[i]
				if err := w.refresh(ctx, dir.ID); err != nil {
					scanned[i] = scannedMarkDir{dir: dir, err: err}
					return nil
				}
				scanned[i] = scannedMarkDir{dir: dir}
				return nil
			})
			if ctx.Err() != nil {
				return
			}
			// Load all refreshed directories' direct children in one batched View
			// transaction instead of issuing one View transaction per directory.
			var okDirIDs []int64
			for i := range scanned {
				if scanned[i].err == nil {
					okDirIDs = append(okDirIDs, scanned[i].dir.ID)
				}
			}
			if len(okDirIDs) > 0 {
				filesByParent, subdirsByParent, batchErr := w.readChildrenForParents(ctx, okDirIDs)
				if batchErr != nil {
					for i := range scanned {
						if scanned[i].err == nil {
							scanned[i].err = batchErr
						}
					}
				} else {
					for i := range scanned {
						if scanned[i].err == nil {
							pid := scanned[i].dir.ID
							scanned[i].files = filesByParent[pid]
							scanned[i].subdirs = subdirsByParent[pid]
						}
					}
				}
			}
			var pendingGroups [][]int64
			flushGroups := func() {
				if len(pendingGroups) == 0 {
					return
				}
				results := w.l.setFileGroupsProcessed(ctx, pendingGroups, w.marked, &w.timing)
				pendingGroups = pendingGroups[:0]
				w.applyCommittedResults(ctx, results)
				w.report()
			}
			for _, item := range scanned {
				if ctx.Err() != nil {
					return
				}
				if item.err != nil {
					flushGroups()
					w.fail(ctx, item.dir.ID, item.err)
					continue
				}
				for _, sub := range item.subdirs {
					if !w.seen[sub.ID] {
						w.seen[sub.ID] = true
						nextLevel = append(nextLevel, sub)
					}
				}
				var dirFiles []int64
				for _, f := range item.files {
					if w.seen[f.ID] {
						continue
					}
					w.seen[f.ID] = true
					if isMarkableFile(f) {
						dirFiles = append(dirFiles, f.ID)
					}
				}
				for fStart := 0; fStart < len(dirFiles); fStart += markBatchSize {
					fEnd := min(fStart+markBatchSize, len(dirFiles))
					pendingGroups = append(pendingGroups, dirFiles[fStart:fEnd])
					if len(pendingGroups) >= markCoalesceBatches {
						flushGroups()
						if ctx.Err() != nil {
							return
						}
					}
				}
			}
			flushGroups()
		}
		current = nextLevel
	}
}

func (w *markWalk) readChildrenForParents(ctx context.Context, parents []int64) (filesByParent map[int64][]Entry, subdirsByParent map[int64][]Entry, err error) {
	filesByParent = make(map[int64][]Entry, len(parents))
	subdirsByParent = make(map[int64][]Entry, len(parents))
	err = w.l.db.View(ctx, func(tx *sql.Tx) error {
		for start := 0; start < len(parents); start += sqlInClauseChunk {
			end := min(start+sqlInClauseChunk, len(parents))
			chunk := parents[start:end]
			args := make([]any, len(chunk))
			for i, pid := range chunk {
				args[i] = pid
			}
			rows, err := tx.QueryContext(ctx, "SELECT id,parent,name,kind FROM entries WHERE parent IN ("+sqlPlaceholders(len(chunk))+") AND present=1 ORDER BY parent,id", args...)
			if err != nil {
				return err
			}
			for rows.Next() {
				var child Entry
				if err = rows.Scan(&child.ID, &child.Parent, &child.Name, &child.Kind); err != nil {
					_ = rows.Close()
					return err
				}
				if child.Kind == "directory" {
					subdirsByParent[child.Parent] = append(subdirsByParent[child.Parent], child)
				} else if isMarkableFile(child) {
					filesByParent[child.Parent] = append(filesByParent[child.Parent], child)
				}
			}
			if err = errors.Join(rows.Err(), rows.Close()); err != nil {
				return err
			}
		}
		return nil
	})
	return filesByParent, subdirsByParent, err
}

func (w *markWalk) childPage(ctx context.Context, parent, after int64) ([]Entry, error) {
	return storage.ReadValue(ctx, w.l.db, func(tx *sql.Tx) ([]Entry, error) {
		rows, err := tx.QueryContext(ctx, "SELECT id,parent,name,kind FROM entries WHERE parent=? AND present=1 AND id>? ORDER BY id LIMIT ?", parent, after, markChildPageSize)
		if err != nil {
			return nil, err
		}
		return storage.CollectRows(rows, func(rows *sql.Rows) (Entry, error) {
			var child Entry
			err := rows.Scan(&child.ID, &child.Parent, &child.Name, &child.Kind)
			return child, err
		})
	})
}

type fileMarkResult struct {
	id      int64
	entry   Entry
	changed int64
	err     error
}

// setFilesProcessedOptions groups the inputs for setFilesProcessed. Timing
// accumulates the batch's lock wait, validation and write durations.
type setFilesProcessedOptions struct {
	IDs    []int64
	Marked bool
	Timing *markTiming
}

func (l *Library) setFilesProcessed(ctx context.Context, options setFilesProcessedOptions) []fileMarkResult {
	return l.setFileGroupsProcessed(ctx, [][]int64{options.IDs}, options.Marked, options.Timing)
}

func (l *Library) setFileGroupsProcessed(ctx context.Context, groups [][]int64, marked bool, timing *markTiming) (files []fileMarkResult) {
	total := 0
	for _, g := range groups {
		total += len(g)
	}
	if total == 0 {
		return nil
	}
	started := time.Now()
	l.mu.Lock()
	defer l.mu.Unlock()
	locked := time.Now()
	timing.lockWait += locked.Sub(started)

	files = make([]fileMarkResult, total)
	allIDs := make([]int64, total)
	type batchSpan struct{ start, end int }
	spans := make([]batchSpan, len(groups))
	pos := 0
	for gi, g := range groups {
		spans[gi] = batchSpan{start: pos, end: pos + len(g)}
		for _, id := range g {
			files[pos].id = id
			allIDs[pos] = id
			pos++
		}
	}

	failSpan := func(s batchSpan, err error) {
		for i := s.start; i < s.end; i++ {
			if files[i].err == nil {
				files[i].changed = 0
				files[i].err = domain.Fail(domain.KindInternal, domain.Failure{Reason: domain.ReasonMarkBatchFailed, Message: "mark batch not committed"}).Wrap(err)
			}
		}
	}
	failAll := func(err error) {
		failSpan(batchSpan{start: 0, end: len(files)}, err)
	}

	// Callbacks run before the read snapshot: they may consult or change the
	// index, and must never run while holding a pooled reader connection.
	busyStarted := time.Now()
	busyFlags := l.checkBusyBatch(ctx, allIDs)
	for i := range files {
		if ctx.Err() != nil {
			break
		}
		if busyFlags[i] {
			files[i].err = errBusy
		}
	}
	timing.busy += time.Since(busyStarted)

	queryStarted := time.Now()
	snapshot, readErr := l.readMarkBatch(ctx, files)
	timing.query += time.Since(queryStarted)

	valid := 0
	readStarted := time.Now()
	if readErr == nil && ctx.Err() == nil {
		valid = l.validateMarkBatch(ctx, files, snapshot)
	}
	timing.fileRead += time.Since(readStarted)
	validated := time.Now()
	timing.validate += validated.Sub(locked)

	if readErr != nil {
		failAll(readErr)
		return
	}
	if err := ctx.Err(); err != nil {
		failAll(err)
		return
	}
	if valid == 0 {
		return
	}
	defer func() { timing.write += time.Since(validated) }()

	// All filesystem and read-pool queries finish before taking the sole
	// writer connection. Keep only SQL in this short transaction.
	committedBatches := 0
	err := l.db.Write(ctx, func(tx *sql.Tx) error {
		if len(spans) == 1 {
			if err := writeMarkSpanTx(ctx, tx, files, marked); err != nil {
				return err
			}
			committedBatches = 1
			return nil
		}
		for si, sp := range spans {
			hasValid := false
			for i := sp.start; i < sp.end; i++ {
				if files[i].err == nil {
					hasValid = true
					break
				}
			}
			if !hasValid {
				continue
			}
			name := "mb_" + strconv.Itoa(si)
			if _, err := tx.ExecContext(ctx, "SAVEPOINT "+name); err != nil {
				return err
			}
			if err := writeMarkSpanTx(ctx, tx, files[sp.start:sp.end], marked); err != nil {
				_, _ = tx.ExecContext(ctx, "ROLLBACK TO SAVEPOINT "+name)
				_, _ = tx.ExecContext(ctx, "RELEASE SAVEPOINT "+name)
				failSpan(sp, err)
				continue
			}
			if _, err := tx.ExecContext(ctx, "RELEASE SAVEPOINT "+name); err != nil {
				return err
			}
			committedBatches++
		}
		return nil
	})
	if err != nil {
		failAll(err)
		return
	}
	timing.batches += committedBatches
	return
}

type markRowKey struct {
	identity string
	size     int64
	mtime    int64
}

func writeMarkSpanTx(ctx context.Context, tx *sql.Tx, files []fileMarkResult, marked bool) error {
	// Deduplicate identical (identity, size, mtime_ns) keys within the batch
	// (e.g., hard links) so only the first occurrence reports changed=1.
	firstByKey := make(map[markRowKey]int, len(files))
	var videoKeys, mediaKeys []markRowKey
	for i := range files {
		f := &files[i]
		if f.err != nil {
			continue
		}
		key := markRowKey{identity: f.entry.Identity, size: f.entry.Size, mtime: f.entry.ModifiedNS}
		if _, dup := firstByKey[key]; dup {
			continue
		}
		firstByKey[key] = i
		if !marked || (!IsImage(f.entry.Name) && !IsAudio(f.entry.Name)) {
			videoKeys = append(videoKeys, key)
		} else {
			mediaKeys = append(mediaKeys, key)
		}
	}
	applyChunk := func(keys []markRowKey, queryBuilder func(int) string) error {
		for start := 0; start < len(keys); start += markSQLChunkSize {
			end := min(start+markSQLChunkSize, len(keys))
			chunk := keys[start:end]
			args := make([]any, 0, len(chunk)*3)
			for _, k := range chunk {
				args = append(args, k.identity, k.size, k.mtime)
			}
			rows, err := tx.QueryContext(ctx, queryBuilder(len(chunk)), args...)
			if err != nil {
				return err
			}
			changed, err := storage.CollectRows(rows, func(rows *sql.Rows) (markRowKey, error) {
				var k markRowKey
				err := rows.Scan(&k.identity, &k.size, &k.mtime)
				return k, err
			})
			if err != nil {
				return err
			}
			for _, k := range changed {
				if idx, ok := firstByKey[k]; ok {
					files[idx].changed = 1
				}
			}
		}
		return nil
	}
	if !marked {
		return applyChunk(videoKeys, func(n int) string {
			return "DELETE FROM marks WHERE (identity,size,mtime_ns) IN (" + buildMultiInsertSQL("VALUES", "(?,?,?)", n) + ") RETURNING identity,size,mtime_ns"
		})
	}
	if len(videoKeys) > 0 {
		if err := applyChunk(videoKeys, func(n int) string {
			return buildMultiInsertSQL("INSERT INTO marks(identity,size,mtime_ns,source,operation) VALUES", "(?,?,?,'marked',NULL)", n) + " ON CONFLICT(identity,size,mtime_ns) DO NOTHING RETURNING identity,size,mtime_ns"
		}); err != nil {
			return err
		}
	}
	if len(mediaKeys) > 0 {
		// Numbering also writes a manual processing state. An explicit media
		// mark must replace it so users can protect an already numbered file.
		if err := applyChunk(mediaKeys, func(n int) string {
			return buildMultiInsertSQL("INSERT INTO marks(identity,size,mtime_ns,source,operation) VALUES", "(?,?,?,'marked',NULL)", n) + " ON CONFLICT(identity,size,mtime_ns) DO UPDATE SET source='marked',operation=NULL WHERE source<>'marked' RETURNING identity,size,mtime_ns"
		}); err != nil {
			return err
		}
	}
	return nil
}
