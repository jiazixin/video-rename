package job

import (
	"context"
	"database/sql"
	"encoding/json/v2"
	"maps"
	"slices"

	"video-rename/internal/domain"
	"video-rename/internal/storage"
)

type scopeTarget struct {
	id, parent int64
	kind       string
	name       string
	identity   string
}

// scopeIndex lives for one Create call. Only selected/active targets and their
// ancestors are loaded; descendants, run status and rename history are not read.
type scopeIndex struct {
	db        *storage.Store
	entries   map[int64]scopeTarget
	ancestors map[int64]map[int64]bool
}

func newScopeIndex(db *storage.Store) *scopeIndex {
	return &scopeIndex{db: db, entries: map[int64]scopeTarget{}, ancestors: map[int64]map[int64]bool{}}
}

func (s *scopeIndex) get(ctx context.Context, id int64) (scopeTarget, error) {
	if e, ok := s.entries[id]; ok {
		return e, nil
	}
	var e scopeTarget
	err := s.db.View(ctx, func(tx *sql.Tx) error {
		return tx.QueryRowContext(ctx, "SELECT id,parent,kind,identity,name FROM entries WHERE id=? AND present=1", id).Scan(&e.id, &e.parent, &e.kind, &e.identity, &e.name)
	})
	if err == nil {
		s.entries[id] = e
	}
	return e, err
}

func (s *scopeIndex) parents(ctx context.Context, id int64) (map[int64]bool, error) {
	if parents, ok := s.ancestors[id]; ok {
		return parents, nil
	}
	parents := map[int64]bool{}
	for current := id; current > 0; {
		if parents[current] || len(parents) >= 1024 {
			return nil, domain.Fail(domain.KindConflict, domain.Failure{Reason: domain.ReasonInvalidHierarchy, Message: "directory hierarchy is invalid"})
		}
		parents[current] = true
		e, err := s.get(ctx, current)
		if err != nil {
			return nil, err
		}
		current = e.parent
	}
	s.ancestors[id] = parents
	return parents, nil
}

func (s *scopeIndex) normalize(ctx context.Context, ids []int64, recursive bool) ([]int64, error) {
	ids = slices.Clone(ids)
	slices.Sort(ids)
	ids = slices.Compact(ids)
	if !recursive {
		return ids, nil
	}
	selected := make(map[int64]bool, len(ids))
	for _, id := range ids {
		selected[id] = true
	}
	result := make([]int64, 0, len(ids))
	for _, id := range ids {
		parents, err := s.parents(ctx, id)
		if err != nil {
			return nil, err
		}
		covered := false
		for ancestor := range maps.Keys(parents) {
			if ancestor != id && selected[ancestor] && s.entries[ancestor].kind == "directory" {
				covered = true
				break
			}
		}
		if !covered {
			result = append(result, id)
		}
	}
	return result, nil
}

func (s *scopeIndex) covers(ctx context.Context, a, b scopeTarget, recursive bool) (bool, error) {
	if a.id == b.id || a.kind == "file" && b.kind == "file" && a.identity == b.identity {
		return true, nil
	}
	if a.kind != "directory" {
		return false, nil
	}
	if !recursive {
		return b.kind == "file" && b.parent == a.id, nil
	}
	parents, err := s.parents(ctx, b.id)
	return parents[a.id], err
}

// All callers create batches through Create's mutex, including scheduled runs.
func (m *Manager) checkOverlap(ctx context.Context, request Request, index *scopeIndex) error {
	type scope struct {
		id        int64
		targets   []int64
		recursive bool
	}
	var scopes []scope
	err := m.db.View(ctx, func(tx *sql.Tx) error {
		rows, err := tx.QueryContext(ctx, "SELECT id,targets,recursive FROM runs WHERE status IN "+domain.ActiveRunStatusesSQL+" ORDER BY id")
		if err != nil {
			return err
		}
		scopes, err = storage.CollectRows(rows, func(rows *sql.Rows) (scope, error) {
			var s scope
			var raw string
			if err := rows.Scan(&s.id, &raw, &s.recursive); err != nil {
				return s, err
			}
			err := json.Unmarshal([]byte(raw), &s.targets)
			return s, err
		})
		return err
	})
	if err != nil {
		return err
	}
	// Reuse the normalization cache for both targets and ancestor relationships.
	unique := map[int64]struct{}{}
	for _, id := range request.Targets {
		unique[id] = struct{}{}
	}
	for _, s := range scopes {
		for _, id := range s.targets {
			unique[id] = struct{}{}
		}
	}
	for id := range maps.Keys(unique) {
		if _, err := index.get(ctx, id); err != nil {
			for _, s := range scopes {
				if slices.Contains(s.targets, id) {
					return domain.Fail(domain.KindConflict, domain.Failure{Reason: domain.ReasonRunTargetsUnavailable, Message: "targets of an unfinished run are unavailable", Details: map[string]any{"run": s.id}})
				}
			}
			return err
		}
	}
	for _, id := range request.Targets {
		a := index.entries[id]
		for _, s := range scopes {
			for _, other := range s.targets {
				covered, err := index.covers(ctx, a, index.entries[other], request.Recursive)
				if err != nil {
					return err
				}
				if !covered {
					covered, err = index.covers(ctx, index.entries[other], a, s.recursive)
					if err != nil {
						return err
					}
				}
				if covered {
					return domain.Fail(domain.KindConflict, domain.Failure{Reason: domain.ReasonRunOverlap, Message: "selection overlaps an unfinished run", Details: map[string]any{"run": s.id}})
				}
			}
		}
	}
	return nil
}

// checkOverlapBatch evaluates recursive occupancy for every id in ids in one
// read-only SQLite snapshot. When no runs are active it avoids per-id queries
// and only checks that each entry is present.
func (m *Manager) checkOverlapBatch(ctx context.Context, ids []int64) []bool {
	out := make([]bool, len(ids))
	if len(ids) == 0 {
		return out
	}
	if ctx.Err() != nil {
		for i := range out {
			out[i] = true
		}
		return out
	}
	type scope struct {
		id        int64
		targets   []int64
		recursive bool
	}
	rawIDs, err := json.Marshal(ids)
	if err != nil {
		for i := range out {
			out[i] = true
		}
		return out
	}
	err = m.db.View(ctx, func(tx *sql.Tx) error {
		rows, err := tx.QueryContext(ctx, "SELECT id,targets,recursive FROM runs WHERE status IN "+domain.ActiveRunStatusesSQL+" ORDER BY id")
		if err != nil {
			return err
		}
		scopes, err := storage.CollectRows(rows, func(rows *sql.Rows) (scope, error) {
			var s scope
			var raw string
			if err := rows.Scan(&s.id, &raw, &s.recursive); err != nil {
				return s, err
			}
			err := json.Unmarshal([]byte(raw), &s.targets)
			return s, err
		})
		if err != nil {
			return err
		}
		entries := make(map[int64]scopeTarget, len(ids))
		entryRows, err := tx.QueryContext(ctx, "SELECT id,parent,kind,identity,name FROM entries WHERE id IN (SELECT value FROM json_each(?)) AND present=1", string(rawIDs))
		if err != nil {
			return err
		}
		loaded, err := storage.CollectRows(entryRows, func(rows *sql.Rows) (e scopeTarget, err error) {
			err = rows.Scan(&e.id, &e.parent, &e.kind, &e.identity, &e.name)
			return e, err
		})
		if err != nil {
			return err
		}
		for _, e := range loaded {
			entries[e.id] = e
		}
		if len(scopes) == 0 {
			for i, id := range ids {
				if _, ok := entries[id]; !ok {
					out[i] = true
				}
			}
			return nil
		}
		// Load all active run targets in one query.
		targetIDs := make([]int64, 0, len(scopes))
		seenTarget := make(map[int64]bool, len(scopes))
		for _, s := range scopes {
			for _, tid := range s.targets {
				if _, exists := entries[tid]; !exists && !seenTarget[tid] {
					seenTarget[tid] = true
					targetIDs = append(targetIDs, tid)
				}
			}
		}
		if len(targetIDs) > 0 {
			rawTargets, err := json.Marshal(targetIDs)
			if err != nil {
				return err
			}
			tRows, err := tx.QueryContext(ctx, "SELECT id,parent,kind,identity,name FROM entries WHERE id IN (SELECT value FROM json_each(?)) AND present=1", string(rawTargets))
			if err != nil {
				return err
			}
			tLoaded, err := storage.CollectRows(tRows, func(rows *sql.Rows) (e scopeTarget, err error) {
				err = rows.Scan(&e.id, &e.parent, &e.kind, &e.identity, &e.name)
				return e, err
			})
			if err != nil {
				return err
			}
			for _, e := range tLoaded {
				entries[e.id] = e
			}
		}
		// If any active run target is unavailable, all overlap checks fail.
		for _, s := range scopes {
			for _, tid := range s.targets {
				if _, ok := entries[tid]; !ok {
					for i := range out {
						out[i] = true
					}
					return nil
				}
			}
		}
		stmt, err := tx.PrepareContext(ctx, "SELECT id,parent,kind,identity,name FROM entries WHERE id=? AND present=1")
		if err != nil {
			return err
		}
		defer func() { _ = stmt.Close() }()
		ancestors := make(map[int64]map[int64]bool)
		getEntry := func(id int64) (scopeTarget, error) {
			if e, ok := entries[id]; ok {
				return e, nil
			}
			var e scopeTarget
			if err := stmt.QueryRowContext(ctx, id).Scan(&e.id, &e.parent, &e.kind, &e.identity, &e.name); err != nil {
				return scopeTarget{}, err
			}
			entries[id] = e
			return e, nil
		}
		getParents := func(id int64) (map[int64]bool, error) {
			if p, ok := ancestors[id]; ok {
				return p, nil
			}
			p := map[int64]bool{}
			for cur := id; cur > 0; {
				if p[cur] || len(p) >= 1024 {
					return nil, domain.Fail(domain.KindConflict, domain.Failure{Reason: domain.ReasonInvalidHierarchy, Message: "directory hierarchy is invalid"})
				}
				p[cur] = true
				e, err := getEntry(cur)
				if err != nil {
					return nil, err
				}
				cur = e.parent
			}
			ancestors[id] = p
			return p, nil
		}
		covers := func(a, b scopeTarget, recursive bool) (bool, error) {
			if a.id == b.id || (a.kind == "file" && b.kind == "file" && a.identity == b.identity) {
				return true, nil
			}
			if a.kind != "directory" {
				return false, nil
			}
			if !recursive {
				return b.kind == "file" && b.parent == a.id, nil
			}
			p, err := getParents(b.id)
			return p[a.id], err
		}
		for i, id := range ids {
			a, ok := entries[id]
			if !ok {
				out[i] = true
				continue
			}
			busy := false
			for _, s := range scopes {
				for _, other := range s.targets {
					b := entries[other]
					c, err := covers(a, b, true)
					if err != nil || c {
						busy = true
						break
					}
					c, err = covers(b, a, s.recursive)
					if err != nil || c {
						busy = true
						break
					}
				}
				if busy {
					break
				}
			}
			out[i] = busy
		}
		return nil
	})
	if err != nil {
		for i := range out {
			out[i] = true
		}
	}
	return out
}
