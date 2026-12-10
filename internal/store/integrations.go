// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

// Integration is an outbound event sink. Config is decrypted JSON.
type Integration struct {
	ID        int64           `json:"id"`
	Type      string          `json:"type"`
	Name      string          `json:"name"`
	Enabled   bool            `json:"enabled"`
	Config    json.RawMessage `json:"config"`
	CreatedAt int64           `json:"created_at"`
	UpdatedAt int64           `json:"updated_at"`
	LastError string          `json:"last_error"`
	LastOKAt  int64           `json:"last_ok_at"`
}

const integrationCols = `id, type, name, enabled, config, created_at, updated_at, last_error, last_ok_at`

func (s *Store) scanIntegration(row interface{ Scan(...any) error }) (*Integration, error) {
	var in Integration
	var sealed []byte
	err := row.Scan(&in.ID, &in.Type, &in.Name, &in.Enabled, &sealed, &in.CreatedAt, &in.UpdatedAt, &in.LastError, &in.LastOKAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	pt, err := s.Box.Open(sealed)
	if err != nil {
		return nil, err
	}
	in.Config = json.RawMessage(pt)
	return &in, nil
}

// ListIntegrations returns all integrations.
func (s *Store) ListIntegrations(ctx context.Context) ([]Integration, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+integrationCols+` FROM integrations ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Integration{}
	for rows.Next() {
		in, err := s.scanIntegration(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *in)
	}
	return out, rows.Err()
}

// IntegrationByID loads one integration.
func (s *Store) IntegrationByID(ctx context.Context, id int64) (*Integration, error) {
	return s.scanIntegration(s.DB.QueryRowContext(ctx, `SELECT `+integrationCols+` FROM integrations WHERE id = ?`, id))
}

// CreateIntegration inserts an integration.
func (s *Store) CreateIntegration(ctx context.Context, typ, name string, enabled bool, cfg json.RawMessage) (*Integration, error) {
	ts := now().Unix()
	res, err := s.DB.ExecContext(ctx, `INSERT INTO integrations(type, name, enabled, config, created_at, updated_at) VALUES (?,?,?,?,?,?)`,
		typ, name, enabled, s.Box.Seal(cfg), ts, ts)
	if err != nil {
		return nil, err
	}
	id, _ := res.LastInsertId()
	return s.IntegrationByID(ctx, id)
}

// UpdateIntegration replaces name, enabled and config.
func (s *Store) UpdateIntegration(ctx context.Context, id int64, name string, enabled bool, cfg json.RawMessage) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE integrations SET name = ?, enabled = ?, config = ?, updated_at = ? WHERE id = ?`,
		name, enabled, s.Box.Seal(cfg), now().Unix(), id)
	return err
}

// IntegrationResult records the outcome of a delivery.
func (s *Store) IntegrationResult(ctx context.Context, id int64, errMsg string) error {
	if errMsg == "" {
		_, err := s.DB.ExecContext(ctx, `UPDATE integrations SET last_error = '', last_ok_at = ? WHERE id = ?`, now().Unix(), id)
		return err
	}
	_, err := s.DB.ExecContext(ctx, `UPDATE integrations SET last_error = ? WHERE id = ?`, errMsg, id)
	return err
}

// DeleteIntegration removes an integration.
func (s *Store) DeleteIntegration(ctx context.Context, id int64) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM integrations WHERE id = ?`, id)
	return err
}
