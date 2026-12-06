package storage

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"time"
)

const maxGroupCommitSize = 64

type writeRequest struct {
	ctx       context.Context
	fn        func(*sql.Tx) error
	exclusive bool
	lead      chan struct{}
	done      chan error
	panicked  bool
	panicVal  any
}

// Write owns one immediate write transaction. The callback must not retain tx
// or perform network, subprocess or filesystem I/O while holding it, except the
// final file identity checks documented in README.md's code exceptions.
// Concurrent callers coalesce into a single WAL/FULL commit using SAVEPOINT
// isolation so each callback's rollback and durability semantics are preserved.
func (s *Store) Write(ctx context.Context, fn func(tx *sql.Tx) error) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	s.writeMu.Lock()
	if !s.writeActive {
		s.writeActive = true
		s.writeMu.Unlock()
		defer s.releaseWriteLeadership()
		return transaction(ctx, s.write, fn)
	}
	waitStart := time.Now()
	s.writeWaitCount.Add(1)
	req := &writeRequest{
		ctx:  ctx,
		fn:   fn,
		lead: make(chan struct{}, 1),
		done: make(chan error, 1),
	}
	s.writePending = append(s.writePending, req)
	s.writeMu.Unlock()

	select {
	case <-req.lead:
		s.writeWaitDuration.Add(int64(time.Since(waitStart)))
		return s.leadGroupCommit(req)
	case err := <-req.done:
		s.writeWaitDuration.Add(int64(time.Since(waitStart)))
		if req.panicked {
			panic(req.panicVal)
		}
		return err
	case <-ctx.Done():
		s.writeWaitDuration.Add(int64(time.Since(waitStart)))
		s.writeMu.Lock()
		if idx := slices.Index(s.writePending, req); idx >= 0 {
			s.writePending = slices.Delete(s.writePending, idx, idx+1)
			s.writeMu.Unlock()
			return ctx.Err()
		}
		s.writeMu.Unlock()
		// Request was already selected as leader or claimed into a batch.
		select {
		case <-req.lead:
			s.leadGroupCommit(req)
			return ctx.Err()
		case err := <-req.done:
			if req.panicked {
				panic(req.panicVal)
			}
			return err
		}
	}
}

func (s *Store) releaseWriteLeadership() {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	if len(s.writePending) == 0 {
		s.writeActive = false
		return
	}
	next := s.writePending[0]
	s.writePending = s.writePending[1:]
	next.lead <- struct{}{}
}

func (s *Store) leadGroupCommit(self *writeRequest) error {
	defer s.releaseWriteLeadership()
	batch := make([]*writeRequest, 1, maxGroupCommitSize)
	batch[0] = self
	s.writeMu.Lock()
	take := 0
	for take < len(s.writePending) && len(batch) < maxGroupCommitSize {
		if s.writePending[take].exclusive {
			break
		}
		batch = append(batch, s.writePending[take])
		take++
	}
	if take > 0 {
		s.writePending = s.writePending[take:]
	}
	s.writeMu.Unlock()

	live := make([]*writeRequest, 0, len(batch))
	var selfErr error
	for _, req := range batch {
		if err := req.ctx.Err(); err != nil {
			if req == self {
				selfErr = err
			} else {
				req.done <- err
			}
			continue
		}
		live = append(live, req)
	}
	if len(live) == 0 {
		return selfErr
	}
	if len(live) == 1 {
		req := live[0]
		if req == self {
			return transaction(req.ctx, s.write, req.fn)
		}
		panicked, panicVal, err := runTransactionSafely(req.ctx, s.write, req.fn)
		if panicked {
			req.panicked = true
			req.panicVal = panicVal
		}
		req.done <- err
		return selfErr
	}
	s.executeGroupCommit(live, self, &selfErr)
	if self.panicked {
		panic(self.panicVal)
	}
	return selfErr
}

func (s *Store) executeGroupCommit(live []*writeRequest, self *writeRequest, selfErr *error) {
	deliver := func(req *writeRequest, err error) {
		if req == self {
			*selfErr = err
		} else {
			req.done <- err
		}
	}
	tx, err := s.write.BeginTx(context.Background(), nil)
	if err != nil {
		wrapped := fmt.Errorf("begin database transaction: %w", err)
		for _, req := range live {
			deliver(req, wrapped)
		}
		return
	}
	rolledBack := false
	defer func() {
		if !rolledBack {
			_ = tx.Rollback()
		}
	}()

	results := make([]error, len(live))
	succeeded := make([]int, 0, len(live))
	for i, req := range live {
		if err := req.ctx.Err(); err != nil {
			results[i] = err
			continue
		}
		sp := "gc_" + strconv.Itoa(i)
		if _, err := tx.ExecContext(context.Background(), "SAVEPOINT "+sp); err != nil {
			results[i] = fmt.Errorf("create savepoint: %w", err)
			continue
		}
		panicked, panicVal, fnErr := runCallbackSafely(req.fn, tx)
		if panicked {
			req.panicked = true
			req.panicVal = panicVal
			_, _ = tx.ExecContext(context.Background(), "ROLLBACK TO SAVEPOINT "+sp)
			_, _ = tx.ExecContext(context.Background(), "RELEASE SAVEPOINT "+sp)
			continue
		}
		if fnErr == nil {
			fnErr = req.ctx.Err()
		}
		if fnErr != nil {
			_, rbErr := tx.ExecContext(context.Background(), "ROLLBACK TO SAVEPOINT "+sp)
			_, relErr := tx.ExecContext(context.Background(), "RELEASE SAVEPOINT "+sp)
			results[i] = errors.Join(fnErr, rbErr, relErr)
			continue
		}
		if _, err := tx.ExecContext(context.Background(), "RELEASE SAVEPOINT "+sp); err != nil {
			results[i] = fmt.Errorf("release savepoint: %w", err)
			continue
		}
		succeeded = append(succeeded, i)
	}

	if len(succeeded) == 0 {
		_ = tx.Rollback()
		rolledBack = true
		for i, req := range live {
			deliver(req, results[i])
		}
		return
	}
	commitErr := tx.Commit()
	rolledBack = true
	if commitErr == nil {
		for i, req := range live {
			deliver(req, results[i])
		}
		return
	}
	// A shared COMMIT failure (such as a deferred foreign key constraint from
	// one callback) must not fail unrelated peers; replay succeeded callbacks
	// in isolated transactions so every caller observes its exact outcome.
	for i, req := range live {
		if !slices.Contains(succeeded, i) {
			deliver(req, results[i])
		}
	}
	for _, i := range succeeded {
		req := live[i]
		if err := req.ctx.Err(); err != nil {
			deliver(req, err)
			continue
		}
		panicked, panicVal, err := runTransactionSafely(req.ctx, s.write, req.fn)
		if panicked {
			req.panicked = true
			req.panicVal = panicVal
		}
		deliver(req, err)
	}
}

func runCallbackSafely(fn func(*sql.Tx) error, tx *sql.Tx) (panicked bool, panicVal any, err error) {
	defer func() {
		if r := recover(); r != nil {
			panicked = true
			panicVal = r
		}
	}()
	return false, nil, fn(tx)
}

func runTransactionSafely(ctx context.Context, db txBeginner, fn func(*sql.Tx) error) (panicked bool, panicVal any, err error) {
	defer func() {
		if r := recover(); r != nil {
			panicked = true
			panicVal = r
		}
	}()
	return false, nil, transaction(ctx, db, fn)
}

// View owns a read-only snapshot. The callback must finish and close all rows
// before returning; neither the transaction nor its rows may escape it.
func (s *Store) View(ctx context.Context, fn func(tx *sql.Tx) error) error {
	return transaction(ctx, s.read, fn)
}

// ReadValue returns a value built entirely within one read-only snapshot.
func ReadValue[T any](ctx context.Context, s *Store, fn func(*sql.Tx) (T, error)) (T, error) {
	var value T
	err := s.View(ctx, func(tx *sql.Tx) error {
		var err error
		value, err = fn(tx)
		return err
	})
	return value, err
}

// WriteValue returns a value only after the write transaction commits.
func WriteValue[T any](ctx context.Context, s *Store, fn func(*sql.Tx) (T, error)) (T, error) {
	var value T
	err := s.Write(ctx, func(tx *sql.Tx) error {
		var err error
		value, err = fn(tx)
		return err
	})
	return value, err
}

func transaction(ctx context.Context, db txBeginner, fn func(*sql.Tx) error) (err error) {
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin database transaction: %w", err)
	}
	defer func() {
		if rollbackErr := tx.Rollback(); rollbackErr != nil && !errors.Is(rollbackErr, sql.ErrTxDone) {
			err = errors.Join(err, fmt.Errorf("roll back database transaction: %w", rollbackErr))
		}
	}()
	if err := fn(tx); err != nil {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit database transaction: %w", err)
	}
	return nil
}

type txBeginner interface {
	BeginTx(context.Context, *sql.TxOptions) (*sql.Tx, error)
}

func (s *Store) acquireExclusiveWrite(ctx context.Context) (func(), error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	s.writeMu.Lock()
	if !s.writeActive {
		s.writeActive = true
		s.writeMu.Unlock()
		return s.releaseWriteLeadership, nil
	}
	waitStart := time.Now()
	s.writeWaitCount.Add(1)
	req := &writeRequest{
		ctx:       ctx,
		exclusive: true,
		lead:      make(chan struct{}, 1),
	}
	s.writePending = append(s.writePending, req)
	s.writeMu.Unlock()

	select {
	case <-req.lead:
		s.writeWaitDuration.Add(int64(time.Since(waitStart)))
		if err := ctx.Err(); err != nil {
			s.releaseWriteLeadership()
			return nil, err
		}
		return s.releaseWriteLeadership, nil
	case <-ctx.Done():
		s.writeWaitDuration.Add(int64(time.Since(waitStart)))
		s.writeMu.Lock()
		if idx := slices.Index(s.writePending, req); idx >= 0 {
			s.writePending = slices.Delete(s.writePending, idx, idx+1)
			s.writeMu.Unlock()
			return nil, ctx.Err()
		}
		s.writeMu.Unlock()
		<-req.lead
		s.releaseWriteLeadership()
		return nil, ctx.Err()
	}
}

// WriteScan publishes an isolated scan database in the sole writer transaction.
// The attachment is scoped to this call and cannot leak into later operations.
func (s *Store) WriteScan(ctx context.Context, path string, fn func(*sql.Tx) error) (err error) {
	release, err := s.acquireExclusiveWrite(ctx)
	if err != nil {
		return err
	}
	defer release()
	conn, err := s.write.Conn(ctx)
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, conn.Close()) }()
	if _, err = conn.ExecContext(ctx, "ATTACH DATABASE ? AS directory_scan", path); err != nil {
		return err
	}
	defer func() {
		cleanup, cancel := Detach(ctx)
		defer cancel()
		_, detachErr := conn.ExecContext(cleanup, "DETACH DATABASE directory_scan")
		err = errors.Join(err, detachErr)
	}()
	return transaction(ctx, conn, fn)
}

// PoolMetrics reports connection-pool pressure without exposing either pool.
type PoolMetrics struct{ Reads, Writes sql.DBStats }

// PoolStats returns a snapshot of the reader and writer connection pools.
func (s *Store) PoolStats() PoolMetrics {
	writes := s.write.Stats()
	writes.WaitCount += s.writeWaitCount.Load()
	writes.WaitDuration += time.Duration(s.writeWaitDuration.Load())
	return PoolMetrics{Reads: s.read.Stats(), Writes: writes}
}
