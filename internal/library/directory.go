package library

import (
	"context"
	"database/sql"
	"os"
	"path/filepath"
	"time"

	"golang.org/x/sys/unix"

	"video-rename/internal/domain"
	"video-rename/internal/storage"
)

// openDirectory pins each indexed ancestor before opening its child. A path
// replacement cannot redirect subsequent relative filesystem operations.
// The caller holds Library.mu and must close the returned directory.
func (l *Library) openDirectory(ctx context.Context, id int64) (*os.File, MediaRoot, error) {
	chain, err := storage.ReadValue(ctx, l.db, func(tx *sql.Tx) ([]Entry, error) {
		c, _, err := l.loadDirectoryChainTx(ctx, tx, id)
		return c, err
	})
	if err != nil {
		return nil, MediaRoot{}, err
	}
	root := l.byRootID[chain[len(chain)-1].ID]
	dir, err := openScanDirectory(root, chain)
	return dir, root, err
}

// openDirectoryTx loads the ancestor chain from an existing SQLite transaction
// and opens the pinned directory without acquiring another pool connection.
func (l *Library) openDirectoryTx(ctx context.Context, tx *sql.Tx, id int64) (*os.File, MediaRoot, error) {
	chain, root, err := l.loadDirectoryChainTx(ctx, tx, id)
	if err != nil {
		return nil, MediaRoot{}, err
	}
	dir, err := openScanDirectory(root, chain)
	return dir, root, err
}

func (l *Library) loadDirectoryChainTx(ctx context.Context, tx *sql.Tx, id int64) ([]Entry, MediaRoot, error) {
	var chain []Entry
	seen := make(map[int64]bool, 8)
	for {
		if id <= 0 || seen[id] || len(chain) > 1024 {
			return nil, MediaRoot{}, errBadHierarchy
		}
		seen[id] = true
		var e Entry
		if err := tx.QueryRowContext(ctx, `SELECT id,parent,name,kind,identity,size,mtime_ns,version FROM entries WHERE id=? AND present=1`, id).Scan(&e.ID, &e.Parent, &e.Name, &e.Kind, &e.Identity, &e.Size, &e.ModifiedNS, &e.Version); err != nil {
			return nil, MediaRoot{}, err
		}
		if e.Kind != "directory" {
			return nil, MediaRoot{}, errNotDirectory
		}
		chain = append(chain, e)
		if root, ok := l.byRootID[id]; ok {
			return chain, root, nil
		}
		id = e.Parent
	}
}

func directorySnapshot(dir *os.File, name string) (domain.Snapshot, error) {
	if name == "." || name == ".." || filepath.Base(name) != name || name == "" {
		return domain.Snapshot{}, errIllegalPath
	}
	var st unix.Stat_t
	if err := unix.Fstatat(int(dir.Fd()), name, &st, unix.AT_SYMLINK_NOFOLLOW); err != nil {
		return domain.Snapshot{}, err
	}
	if st.Mode&unix.S_IFMT != unix.S_IFREG && st.Mode&unix.S_IFMT != unix.S_IFDIR {
		return domain.Snapshot{}, errSymlink
	}
	return domain.Snapshot{Dev: uint64(st.Dev), Ino: uint64(st.Ino), Size: st.Size, ModTime: time.Unix(st.Mtim.Sec, st.Mtim.Nsec)}, nil
}
