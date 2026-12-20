// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

// DiagRun is a persisted diagnostic run.
type DiagRun struct {
	ID         int64           `json:"id"`
	Kind       string          `json:"kind"`
	Params     json.RawMessage `json:"params"`
	Status     string          `json:"status"` // running | done | failed | cancelled
	Result     json.RawMessage `json:"result"`
	UserID     *int64          `json:"user_id"`
	StartedAt  int64           `json:"started_at"`
	FinishedAt int64           `json:"finished_at"`
}

// CreateDiagRun inserts a running diagnostic run.
func (s *Store) CreateDiagRun(ctx context.Context, kind string, params any, userID *int64) (int64, error) {
	b, err := json.Marshal(params)
	if err != nil {
		return 0, err
	}
	res, err := s.DB.ExecContext(ctx, `INSERT INTO diag_runs(kind, params, status, user_id, started_at) VALUES (?,?,'running',?,?)`, kind, string(b), userID, now().UnixMilli())
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

// UpdateDiagRun stores progress/result; finished sets finished_at.
func (s *Store) UpdateDiagRun(ctx context.Context, id int64, status string, result any, finished bool) error {
	b, err := json.Marshal(result)
	if err != nil {
		return err
	}
	var fin int64
	if finished {
		fin = now().UnixMilli()
	}
	_, err = s.DB.ExecContext(ctx, `UPDATE diag_runs SET status = ?, result = ?, finished_at = CASE WHEN ? > 0 THEN ? ELSE finished_at END WHERE id = ?`, status, string(b), fin, fin, id)
	return err
}

// StaleDiagRunError is the reason stored on a run that was still running when
// the process that started it exited.
const StaleDiagRunError = "interrupted: HopLight restarted while this run was in progress"

// FailStaleDiagRuns marks runs left "running" by a previous process as failed
// and stores StaleDiagRunError as the result's "error" member, keeping any
// progress the run had already written.
func (s *Store) FailStaleDiagRuns(ctx context.Context) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE diag_runs
SET status = 'failed', finished_at = ?,
    result = json_set(CASE WHEN json_valid(result) AND json_type(result) = 'object' THEN result ELSE '{}' END, '$.error', ?)
WHERE status = 'running'`, now().UnixMilli(), StaleDiagRunError)
	return err
}

func scanDiagRun(row interface{ Scan(...any) error }) (*DiagRun, error) {
	var d DiagRun
	var params, result string
	var uid sql.NullInt64
	err := row.Scan(&d.ID, &d.Kind, &params, &d.Status, &result, &uid, &d.StartedAt, &d.FinishedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	d.Params, d.Result = json.RawMessage(params), json.RawMessage(result)
	if uid.Valid {
		d.UserID = &uid.Int64
	}
	return &d, nil
}

const diagCols = `id, kind, params, status, result, user_id, started_at, finished_at`

// DiagRunByID loads a run.
func (s *Store) DiagRunByID(ctx context.Context, id int64) (*DiagRun, error) {
	return scanDiagRun(s.DB.QueryRowContext(ctx, `SELECT `+diagCols+` FROM diag_runs WHERE id = ?`, id))
}

// ListDiagRuns returns recent runs, newest first.
func (s *Store) ListDiagRuns(ctx context.Context, limit int) ([]DiagRun, error) {
	if limit <= 0 || limit > 500 {
		limit = 50
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT `+diagCols+` FROM diag_runs ORDER BY id DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []DiagRun{}
	for rows.Next() {
		d, err := scanDiagRun(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *d)
	}
	return out, rows.Err()
}

// ListDiagRunsFor returns recent runs that concern one repeater, newest first:
// link tests whose params name it as the repeater, and repeat traces whose
// params name it as the target. The key is matched case-insensitively and in
// full; a trace to a prefix is not matched.
func (s *Store) ListDiagRunsFor(ctx context.Context, repeater string, limit int) ([]DiagRun, error) {
	if limit <= 0 || limit > 500 {
		limit = 50
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT `+diagCols+` FROM diag_runs
WHERE json_valid(params) AND (lower(json_extract(params, '$.repeater')) = lower(?1) OR lower(json_extract(params, '$.target')) = lower(?1))
ORDER BY id DESC LIMIT ?2`, repeater, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []DiagRun{}
	for rows.Next() {
		d, err := scanDiagRun(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *d)
	}
	return out, rows.Err()
}
