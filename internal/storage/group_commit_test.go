package storage

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"path/filepath"
	"sync"
	"testing"
)

func TestGroupCommitCoalescesAndIsolatesFailures(t *testing.T) {
	t.Parallel()
	s, err := Open(t.Context(), filepath.Join(t.TempDir(), "group.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := s.Close(); err != nil {
			t.Error(err)
		}
	})

	const workers = 32
	gate := make(chan struct{})
	started := make(chan struct{})
	var wg sync.WaitGroup
	wg.Go(func() {
		err := s.Write(t.Context(), func(tx *sql.Tx) error {
			close(started)
			<-gate
			_, err := tx.ExecContext(t.Context(), "INSERT INTO sessions VALUES('leader',1,'fp')")
			return err
		})
		if err != nil {
			t.Errorf("leader write: %v", err)
		}
	})
	<-started

	errs := make([]error, workers)
	panicked := make([]bool, workers)
	wantErr := errors.New("intentional rollback")
	for i := range workers {
		wg.Go(func() {
			defer func() {
				if r := recover(); r != nil {
					panicked[i] = true
				}
			}()
			errs[i] = s.Write(t.Context(), func(tx *sql.Tx) error {
				token := fmt.Sprintf("tok-%02d", i)
				if _, err := tx.ExecContext(t.Context(), "INSERT INTO sessions VALUES(?,1,'fp')", token); err != nil {
					return err
				}
				if i%4 == 1 {
					return wantErr
				}
				if i%4 == 2 {
					panic("worker panic")
				}
				return nil
			})
		})
	}
	// Release the leader once peers are queued so they coalesce into a batch.
	for {
		s.writeMu.Lock()
		queued := len(s.writePending)
		s.writeMu.Unlock()
		if queued == workers {
			break
		}
	}
	close(gate)
	wg.Wait()

	var wantRows int
	for i := range workers {
		switch i % 4 {
		case 1:
			if !errors.Is(errs[i], wantErr) || panicked[i] {
				t.Fatalf("worker %d: got err=%v panicked=%v, want %v", i, errs[i], panicked[i], wantErr)
			}
		case 2:
			if !panicked[i] {
				t.Fatalf("worker %d: expected panic propagation, got err=%v", i, errs[i])
			}
		default:
			if errs[i] != nil || panicked[i] {
				t.Fatalf("worker %d: got err=%v panicked=%v, want nil", i, errs[i], panicked[i])
			}
			wantRows++
		}
	}

	var count int
	if err := s.View(t.Context(), func(tx *sql.Tx) error {
		return tx.QueryRowContext(t.Context(), "SELECT count(*) FROM sessions").Scan(&count)
	}); err != nil {
		t.Fatal(err)
	}
	// leader + every succeeded worker; failed and panicked workers rolled back.
	if count != wantRows+1 {
		t.Fatalf("got %d persisted sessions, want %d", count, wantRows+1)
	}
}

func TestGroupCommitCancellationWhileQueued(t *testing.T) {
	t.Parallel()
	s, err := Open(t.Context(), filepath.Join(t.TempDir(), "cancel.sqlite"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := s.Close(); err != nil {
			t.Error(err)
		}
	})

	gate := make(chan struct{})
	started := make(chan struct{})
	var wg sync.WaitGroup
	wg.Go(func() {
		_ = s.Write(t.Context(), func(tx *sql.Tx) error {
			close(started)
			<-gate
			return nil
		})
	})
	<-started

	ctx, cancel := context.WithCancel(t.Context())
	done := make(chan error, 1)
	wg.Go(func() {
		done <- s.Write(ctx, func(tx *sql.Tx) error {
			_, err := tx.ExecContext(ctx, "INSERT INTO sessions VALUES('never',1,'fp')")
			return err
		})
	})
	for {
		s.writeMu.Lock()
		queued := len(s.writePending)
		s.writeMu.Unlock()
		if queued == 1 {
			break
		}
	}
	cancel()
	if err := <-done; !errors.Is(err, context.Canceled) {
		t.Fatalf("got %v, want context.Canceled", err)
	}
	close(gate)
	wg.Wait()

	var count int
	if err := s.View(t.Context(), func(tx *sql.Tx) error {
		return tx.QueryRowContext(t.Context(), "SELECT count(*) FROM sessions").Scan(&count)
	}); err != nil || count != 0 {
		t.Fatalf("got %d rows err=%v, want 0", count, err)
	}
}
