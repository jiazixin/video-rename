package library

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json/v2"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"time"

	"golang.org/x/sys/unix"

	"video-rename/internal/domain"
)

// Stored in the existing fingerprint column. Keep the exact observations used
// for validation, including non-participating files and child directories.
type numberingDirectorySnapshot struct {
	Version int                      `json:"version"`
	Hash    string                   `json:"hash"`
	Entries []numberingEntrySnapshot `json:"entries"`
}
type numberingEntrySnapshot struct {
	Name       string `json:"name"`
	Type       string `json:"type"`
	Identity   string `json:"identity"`
	Size       int64  `json:"size"`
	ModifiedNS int64  `json:"mtime_ns"`
}

// Read bounded pages and observe cancellation between filesystem operations.
// A filesystem call already in progress must return before cancellation is seen.
func scanNumberingDirectory(ctx context.Context, path string, visit func(os.DirEntry) error) (err error) {
	if err := ctx.Err(); err != nil {
		return err
	}
	root, err := os.OpenRoot(path)
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, root.Close()) }()
	dir, err := root.Open(".")
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, dir.Close()) }()
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		entries, readErr := dir.ReadDir(refreshPageSize)
		for _, entry := range entries {
			if err := ctx.Err(); err != nil {
				return err
			}
			if err := visit(entry); err != nil {
				return err
			}
		}
		if errors.Is(readErr, io.EOF) {
			return ctx.Err()
		}
		if readErr != nil {
			return readErr
		}
	}
}

const (
	numberingSnapshotVersion = 5
	regularFileTypeString    = "----------"
)

func modeTypeString(mode uint32) string {
	switch mode & unix.S_IFMT {
	case unix.S_IFREG:
		return regularFileTypeString
	case unix.S_IFDIR:
		return "d---------"
	case unix.S_IFLNK:
		return "L---------"
	case unix.S_IFIFO:
		return "p---------"
	case unix.S_IFSOCK:
		return "S---------"
	case unix.S_IFBLK:
		return "D---------"
	case unix.S_IFCHR:
		return "Dc--------"
	default:
		return "?---------"
	}
}

func directoryFingerprint(ctx context.Context, root MediaRoot, path string) (string, error) {
	raw, _, err := directoryFingerprintWithEntries(ctx, root, path)
	return raw, err
}

func directoryFingerprintWithEntries(ctx context.Context, root MediaRoot, path string) (string, []numberingEntrySnapshot, error) {
	snapshot, err := captureNumberingSnapshot(ctx, root, path)
	if err != nil {
		return "", nil, err
	}
	encoded, err := json.Marshal(snapshot)
	if err := ctx.Err(); err != nil {
		return "", nil, err
	}
	return string(encoded), snapshot.Entries, err
}

func captureNumberingSnapshot(ctx context.Context, root MediaRoot, path string) (snapshot numberingDirectorySnapshot, err error) {
	if err := ctx.Err(); err != nil {
		return numberingDirectorySnapshot{}, err
	}
	osRoot, err := os.OpenRoot(path)
	if err != nil {
		return numberingDirectorySnapshot{}, err
	}
	defer func() { err = errors.Join(err, osRoot.Close()) }()
	dir, err := osRoot.Open(".")
	if err != nil {
		return numberingDirectorySnapshot{}, err
	}
	defer func() { err = errors.Join(err, dir.Close()) }()

	snapshot = numberingDirectorySnapshot{Version: numberingSnapshotVersion, Entries: []numberingEntrySnapshot{}}
	dirFD := int(dir.Fd())
	for {
		if err := ctx.Err(); err != nil {
			return numberingDirectorySnapshot{}, err
		}
		batch, readErr := dir.ReadDir(refreshPageSize)
		if len(batch) > 0 {
			page := make([]numberingEntrySnapshot, len(batch))
			if err := runParallel(ctx, len(batch), func(i int) error {
				name := batch[i].Name()
				if name == "" || name == "." || name == ".." || filepath.Base(name) != name {
					return errIllegalPath
				}
				var st unix.Stat_t
				if err := unix.Fstatat(dirFD, name, &st, unix.AT_SYMLINK_NOFOLLOW); err != nil {
					return err
				}
				snap := domain.Snapshot{
					Dev:     uint64(st.Dev),
					Ino:     uint64(st.Ino),
					Size:    st.Size,
					ModTime: time.Unix(st.Mtim.Sec, st.Mtim.Nsec),
				}
				identity, sameDevice := root.entryIdentity(snap)
				if !sameDevice {
					identity = crossDeviceIdentity(snap)
				}
				entry := numberingEntrySnapshot{
					Name:     name,
					Type:     modeTypeString(uint32(st.Mode)),
					Identity: identity,
				}
				// Descendant contents and permission bits are not part of this rename plan.
				if st.Mode&unix.S_IFMT != unix.S_IFDIR {
					entry.Size = snap.Size
					entry.ModifiedNS = stamp(snap)
				}
				page[i] = entry
				return nil
			}); err != nil {
				return numberingDirectorySnapshot{}, err
			}
			snapshot.Entries = append(snapshot.Entries, page...)
		}
		if errors.Is(readErr, io.EOF) {
			break
		}
		if readErr != nil {
			return numberingDirectorySnapshot{}, readErr
		}
	}
	if err := ctx.Err(); err != nil {
		return numberingDirectorySnapshot{}, err
	}
	// ReadDir pages follow filesystem order; snapshots use lexical name order.
	slices.SortFunc(snapshot.Entries, func(a, b numberingEntrySnapshot) int {
		return cmp.Compare(a.Name, b.Name)
	})
	hash := sha256.New()
	var lineBuf []byte
	for _, entry := range snapshot.Entries {
		if err := ctx.Err(); err != nil {
			return numberingDirectorySnapshot{}, err
		}
		lineBuf = lineBuf[:0]
		lineBuf = strconv.AppendQuote(lineBuf, entry.Name)
		lineBuf = append(lineBuf, ':')
		lineBuf = strconv.AppendQuote(lineBuf, entry.Type)
		lineBuf = append(lineBuf, ':')
		lineBuf = strconv.AppendQuote(lineBuf, entry.Identity)
		lineBuf = append(lineBuf, ':')
		lineBuf = strconv.AppendInt(lineBuf, entry.Size, 10)
		lineBuf = append(lineBuf, ':')
		lineBuf = strconv.AppendInt(lineBuf, entry.ModifiedNS, 10)
		lineBuf = append(lineBuf, '\n')
		_, _ = hash.Write(lineBuf)
	}
	snapshot.Hash = hex.EncodeToString(hash.Sum(nil))
	return snapshot, nil
}

func decodeNumberingSnapshot(raw string) (numberingDirectorySnapshot, bool) {
	var snapshot numberingDirectorySnapshot
	err := json.Unmarshal([]byte(raw), &snapshot)
	return snapshot, err == nil && snapshot.Version == numberingSnapshotVersion && snapshot.Hash != ""
}
func numberingFingerprintLabel(raw string) string {
	if snapshot, ok := decodeNumberingSnapshot(raw); ok {
		return fmt.Sprintf("v%d:%s (%d entries)", snapshot.Version, snapshot.Hash, len(snapshot.Entries))
	}
	return "invalid directory snapshot"
}

// Compare the captured snapshots, not a second filesystem read that might
// already reflect another cache refresh. No retry is used to bypass a failure.
func describeNumberingSnapshotDiff(detail *strings.Builder, before, after string) bool {
	old, ok := decodeNumberingSnapshot(before)
	if !ok {
		return false
	}
	current, ok := decodeNumberingSnapshot(after)
	if !ok {
		return false
	}
	byName := make(map[string]numberingEntrySnapshot, len(current.Entries))
	for _, e := range current.Entries {
		byName[e.Name] = e
	}
	count := 0
	report := func(format string, args ...any) {
		if count < 20 {
			fmt.Fprintf(detail, format, args...)
		}
		count++
	}
	for _, a := range old.Entries {
		b, exists := byName[a.Name]
		if !exists {
			report("entry %q: missing from the current listing; preview kind=%s, identity=%s\n", a.Name, a.Type, a.Identity)
			continue
		}
		delete(byName, a.Name)
		if a != b {
			report("entry %q: kind %s -> %s; identity (root:inode) %s -> %s; size %d -> %d; mtime_ns %d -> %d\n", a.Name, a.Type, b.Type, a.Identity, b.Identity, a.Size, b.Size, a.ModifiedNS, b.ModifiedNS)
		}
	}
	for _, b := range current.Entries {
		if _, exists := byName[b.Name]; exists {
			report("new entry %q: kind=%s; identity=%s; size=%d; mtime_ns=%d\n", b.Name, b.Type, b.Identity, b.Size, b.ModifiedNS)
		}
	}
	fmt.Fprintf(detail, "%d entries differ (at most 20 shown); values are those read by the preview and by this check.\n", count)
	if count == 0 {
		fmt.Fprintln(detail, "entries match, but the fingerprint format or digest differs; preview again.")
	}
	return true
}
