package library

import (
	"context"
	"os"
	"runtime"
	"sync"
	"sync/atomic"
)

const (
	refreshPageSize        = 128
	refreshMetadataWorkers = 4
	inlineMetadataLimit    = 16
	maxMetadataConcurrency = 16
)

func metadataWorkerCount(n int) int {
	workers := min(max(runtime.GOMAXPROCS(0), 8), maxMetadataConcurrency)
	return min(workers, n)
}

// Refresh rescans directory id.
func (l *Library) Refresh(ctx context.Context, id int64) error {
	_, err := l.ScanDirectory(ctx, id)
	return err
}

type scannedDirectoryEntry struct {
	name, kind, identity string
	mtime                int64
	size                 int64
}

// readDirectoryMetadata joins all workers, including on cancellation or failure.
func readDirectoryMetadata(ctx context.Context, batch []os.DirEntry, inspect func(os.DirEntry) (scannedDirectoryEntry, error)) ([]scannedDirectoryEntry, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	scanned := make([]scannedDirectoryEntry, len(batch))
	errorsByIndex := make([]error, len(batch))
	var next atomic.Int64
	var firstFailure atomic.Int64
	firstFailure.Store(int64(len(batch)))
	var workers sync.WaitGroup
	for range min(refreshMetadataWorkers, len(batch)) {
		workers.Go(func() {
			for ctx.Err() == nil {
				i := int(next.Add(1) - 1)
				if i >= len(batch) || int64(i) > firstFailure.Load() || ctx.Err() != nil {
					return
				}
				var err error
				scanned[i], err = inspect(batch[i])
				if err != nil {
					errorsByIndex[i] = err
					// Stop later work but finish every earlier reserved index,
					// so the reported error does not depend on completion order.
					for previous := firstFailure.Load(); int64(i) < previous; previous = firstFailure.Load() {
						if firstFailure.CompareAndSwap(previous, int64(i)) {
							break
						}
					}
					return
				}
			}
		})
	}
	workers.Wait()
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	for _, err := range errorsByIndex {
		if err != nil {
			return nil, err
		}
	}
	return scanned, nil
}

// runParallel executes fn(i) for i in [0, n) using bounded workers. It runs
// inline for small n and always joins all workers before returning.
func runParallel(ctx context.Context, n int, fn func(i int) error) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if n == 0 {
		return nil
	}
	if n <= inlineMetadataLimit {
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
	errorsByIndex := make([]error, n)
	var next atomic.Int64
	var firstFailure atomic.Int64
	firstFailure.Store(int64(n))
	var workers sync.WaitGroup
	for range metadataWorkerCount(n) {
		workers.Go(func() {
			for ctx.Err() == nil {
				i := int(next.Add(1) - 1)
				if i >= n || int64(i) > firstFailure.Load() || ctx.Err() != nil {
					return
				}
				if err := fn(i); err != nil {
					errorsByIndex[i] = err
					for previous := firstFailure.Load(); int64(i) < previous; previous = firstFailure.Load() {
						if firstFailure.CompareAndSwap(previous, int64(i)) {
							break
						}
					}
					return
				}
			}
		})
	}
	workers.Wait()
	if err := ctx.Err(); err != nil {
		return err
	}
	for _, err := range errorsByIndex {
		if err != nil {
			return err
		}
	}
	return nil
}
