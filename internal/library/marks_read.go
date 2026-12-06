package library

import (
	"context"
	"database/sql"
	"errors"
	"path/filepath"
	"strings"
	"time"

	"golang.org/x/sys/unix"

	"video-rename/internal/discovery"
	"video-rename/internal/domain"
	"video-rename/internal/storage"
)

// markBatchSnapshot contains only this batch's indexed entries and ancestors.
// It is loaded after Busy callbacks, while Library.mu excludes mutations and
// scan publication. The read transaction closes before any filesystem I/O.
type markBatchSnapshot map[int64]Entry

func (s markBatchSnapshot) lookup(ctx context.Context, id int64) (Entry, error) {
	if err := ctx.Err(); err != nil {
		return Entry{}, err
	}
	e, ok := s[id]
	if !ok {
		return Entry{}, sql.ErrNoRows
	}
	return e, nil
}

func (l *Library) readMarkBatch(ctx context.Context, files []fileMarkResult) (markBatchSnapshot, error) {
	ids := make([]int64, len(files))
	for i := range files {
		ids[i] = files[i].id
	}
	snapshot := make(markBatchSnapshot, len(files)+1)
	err := l.db.View(ctx, func(tx *sql.Tx) (err error) {
		pending, err := readPendingOperations(ctx, tx)
		if err != nil {
			return err
		}
		for start := 0; start < len(ids); start += sqlInClauseChunk {
			end := min(start+sqlInClauseChunk, len(ids))
			chunk := ids[start:end]
			args := make([]any, len(chunk))
			for i, id := range chunk {
				args[i] = id
			}
			rows, err := tx.QueryContext(ctx, `SELECT id,parent,name,kind,identity,size,mtime_ns,version
 FROM entries WHERE id IN (`+sqlPlaceholders(len(chunk))+`) AND present=1`, args...)
			if err != nil {
				return err
			}
			entries, err := storage.CollectRows(rows, func(rows *sql.Rows) (e Entry, err error) {
				err = rows.Scan(&e.ID, &e.Parent, &e.Name, &e.Kind, &e.Identity, &e.Size, &e.ModifiedNS, &e.Version)
				return e, err
			})
			if err != nil {
				return err
			}
			for _, e := range entries {
				snapshot[e.ID] = e
			}
		}
		statement, err := tx.PrepareContext(ctx, `SELECT id,parent,name,kind,identity,size,mtime_ns,version
 FROM entries WHERE id=? AND present=1`)
		if err != nil {
			return err
		}
		defer func() { err = errors.Join(err, statement.Close()) }()
		// Cache verified ancestor chains by parent ID within this read snapshot
		// so large same-directory batches walk each directory chain only once.
		ancestorErrByParent := make(map[int64]error, 16)
		for i := range files {
			file := &files[i]
			// Availability errors retain precedence over the Busy result.
			if err := pending.check(ctx, tx, file.id); err != nil {
				file.err = err
			}
			if file.err != nil {
				continue
			}
			file.entry, file.err = snapshot.lookup(ctx, file.id)
			if file.err == nil && !isMarkableFile(file.entry) {
				file.err = errChanged
			}
			if file.err == nil {
				if cachedErr, ok := ancestorErrByParent[file.entry.Parent]; ok {
					file.err = cachedErr
				} else {
					loadErr := snapshot.loadAncestors(ctx, statement, file.entry)
					ancestorErrByParent[file.entry.Parent] = loadErr
					file.err = loadErr
				}
			}
		}
		return ctx.Err()
	})
	return snapshot, err
}

func (s markBatchSnapshot) loadAncestors(ctx context.Context, statement *sql.Stmt, e Entry) error {
	seen := map[int64]bool{}
	for e.Parent != 0 {
		if err := ctx.Err(); err != nil {
			return err
		}
		if e.ID <= 0 || e.Parent <= 0 || seen[e.ID] || len(seen) > 1024 {
			return errBadHierarchy
		}
		seen[e.ID] = true
		parent, ok := s[e.Parent]
		if !ok {
			err := statement.QueryRowContext(ctx, e.Parent).Scan(&parent.ID, &parent.Parent, &parent.Name, &parent.Kind, &parent.Identity, &parent.Size, &parent.ModifiedNS, &parent.Version)
			if err != nil {
				return err
			}
			s[parent.ID] = parent
		}
		e = parent
	}
	return nil
}

func isMarkableFile(e Entry) bool {
	return e.Kind == "file" && (discovery.IsVideoExtension(e.Name) || IsImage(e.Name) || IsAudio(e.Name))
}

func (l *Library) buildParentChainFromSnapshot(parentID int64, snapshot markBatchSnapshot) (MediaRoot, []Entry, error) {
	var chain []Entry
	seen := make(map[int64]bool, 8)
	cur := parentID
	for {
		if cur <= 0 || seen[cur] || len(chain) > 1024 {
			return MediaRoot{}, nil, errBadHierarchy
		}
		seen[cur] = true
		e, ok := snapshot[cur]
		if !ok {
			return MediaRoot{}, nil, sql.ErrNoRows
		}
		if e.Kind != "directory" {
			return MediaRoot{}, nil, errNotDirectory
		}
		if e.Parent != 0 && (e.Name == "" || e.Name == "." || e.Name == ".." || filepath.Base(e.Name) != e.Name || strings.ContainsAny(e.Name, "/\\")) {
			return MediaRoot{}, nil, errIllegalPath
		}
		chain = append(chain, e)
		if root, ok := l.byRootID[cur]; ok {
			return root, chain, nil
		}
		cur = e.Parent
	}
}

// validateMarkBatch pins each unique parent directory once (verifying root and
// every ancestor with O_NOFOLLOW) and runs Fstatat on each leaf in parallel.
// Disk identity is never cached across batches.
func (l *Library) validateMarkBatch(ctx context.Context, files []fileMarkResult, snapshot markBatchSnapshot) int {
	type parentGroup struct {
		parentID int64
		indices  []int
	}
	groupByParent := make(map[int64]int, 8)
	groups := make([]parentGroup, 0, 8)
	for i := range files {
		if files[i].err != nil {
			continue
		}
		pid := files[i].entry.Parent
		if gIdx, ok := groupByParent[pid]; ok {
			groups[gIdx].indices = append(groups[gIdx].indices, i)
		} else {
			groupByParent[pid] = len(groups)
			groups = append(groups, parentGroup{parentID: pid, indices: []int{i}})
		}
	}
	if len(groups) == 0 {
		return 0
	}

	validateGroup := func(g parentGroup) {
		if ctx.Err() != nil {
			return
		}
		root, chain, err := l.buildParentChainFromSnapshot(g.parentID, snapshot)
		if err != nil {
			for _, idx := range g.indices {
				files[idx].err = err
			}
			return
		}
		dir, err := openScanDirectory(root, chain)
		if err != nil {
			for _, idx := range g.indices {
				files[idx].err = err
			}
			return
		}
		defer func() { _ = dir.Close() }()
		dirFD := int(dir.Fd())
		checkLeaf := func(pos int) error {
			idx := g.indices[pos]
			e := files[idx].entry
			if e.Name == "" || e.Name == "." || e.Name == ".." || filepath.Base(e.Name) != e.Name || strings.ContainsAny(e.Name, "/\\") {
				files[idx].err = errIllegalPath
				return nil
			}
			var st unix.Stat_t
			if err := unix.Fstatat(dirFD, e.Name, &st, unix.AT_SYMLINK_NOFOLLOW); err != nil {
				files[idx].err = err
				return nil
			}
			if st.Mode&unix.S_IFMT == unix.S_IFLNK {
				files[idx].err = errSymlink
				return nil
			}
			if st.Mode&unix.S_IFMT != unix.S_IFREG {
				files[idx].err = errChanged
				return nil
			}
			snap := domain.Snapshot{
				Dev:     uint64(st.Dev),
				Ino:     uint64(st.Ino),
				Size:    st.Size,
				ModTime: time.Unix(st.Mtim.Sec, st.Mtim.Nsec),
			}
			if !root.matches(snap, e.Identity) || snap.Size != e.Size || stamp(snap) != e.ModifiedNS {
				files[idx].err = errChanged
			}
			return nil
		}
		// When multiple parent groups run in parallel, check leaves inline per
		// group; when one large directory dominates, parallelize across leaves.
		if len(groups) == 1 {
			_ = runParallel(ctx, len(g.indices), checkLeaf)
		} else {
			for pos := range g.indices {
				if ctx.Err() != nil {
					return
				}
				_ = checkLeaf(pos)
			}
		}
	}

	if len(groups) == 1 {
		validateGroup(groups[0])
	} else {
		_ = runParallel(ctx, len(groups), func(i int) error {
			validateGroup(groups[i])
			return nil
		})
	}

	valid := 0
	for i := range files {
		if files[i].err == nil {
			valid++
		}
	}
	return valid
}
