// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"
	"time"
	"unicode/utf8"
)

// Marker limits.
const (
	MarkerLabelMax    = 80   // characters
	MarkerNoteMax     = 1000 // bytes
	MarkerReadingsMax = 2048 // bytes
)

// MarkerKinds are the accepted Marker.Kind values.
var MarkerKinds = []string{"antenna", "power", "firmware", "config", "note"}

// ErrMarkerInvalid wraps every marker validation failure; the message is safe
// to show to the caller.
var ErrMarkerInvalid = errors.New("invalid marker")

func markerInvalid(format string, a ...any) error {
	return fmt.Errorf("%w: %s", ErrMarkerInvalid, fmt.Sprintf(format, a...))
}

// Marker is an event an operator recorded on a node's timeline.
type Marker struct {
	ID        int64           `json:"id"`
	PublicKey string          `json:"public_key"`
	At        time.Time       `json:"at"`
	Kind      string          `json:"kind"`
	Label     string          `json:"label"`
	Note      string          `json:"note"`
	Readings  json.RawMessage `json:"readings,omitempty"`
	CreatedBy *int64          `json:"created_by"`
	CreatedAt time.Time       `json:"created_at"`
}

// MarkerPatch holds the fields a PATCH may change; nil leaves a field as is.
// Readings are set at creation and not edited.
type MarkerPatch struct {
	At    *time.Time
	Kind  *string
	Label *string
	Note  *string
}

func validKind(k string) error {
	if !slices.Contains(MarkerKinds, k) {
		return markerInvalid("kind must be one of %s", strings.Join(MarkerKinds, ", "))
	}
	return nil
}

func cleanLabel(l string) (string, error) {
	l = strings.TrimSpace(l)
	if l == "" {
		return "", markerInvalid("label is required")
	}
	if utf8.RuneCountInString(l) > MarkerLabelMax {
		return "", markerInvalid("label is limited to %d characters", MarkerLabelMax)
	}
	return l, nil
}

func validNote(n string) error {
	if len(n) > MarkerNoteMax {
		return markerInvalid("note is limited to %d bytes", MarkerNoteMax)
	}
	return nil
}

func validReadings(r json.RawMessage) error {
	if len(r) == 0 {
		return nil
	}
	if len(r) > MarkerReadingsMax {
		return markerInvalid("readings are limited to %d bytes", MarkerReadingsMax)
	}
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(r, &obj); err != nil || obj == nil {
		return markerInvalid("readings must be a JSON object")
	}
	return nil
}

// CreateMarker validates and stores m, filling ID, Label (trimmed) and
// CreatedAt.
func (s *Store) CreateMarker(ctx context.Context, m Marker) (*Marker, error) {
	var err error
	if err = validKind(m.Kind); err != nil {
		return nil, err
	}
	if m.Label, err = cleanLabel(m.Label); err != nil {
		return nil, err
	}
	if err = validNote(m.Note); err != nil {
		return nil, err
	}
	if err = validReadings(m.Readings); err != nil {
		return nil, err
	}
	m.PublicKey = strings.ToLower(m.PublicKey)
	m.CreatedAt = now().UTC()
	var readings any
	if len(m.Readings) > 0 {
		readings = string(m.Readings)
	}
	res, err := s.DB.ExecContext(ctx, `INSERT INTO node_markers(public_key, at, kind, label, note, readings, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)`,
		m.PublicKey, m.At.UnixMilli(), m.Kind, m.Label, m.Note, readings, m.CreatedBy, m.CreatedAt.UnixMilli())
	if err != nil {
		return nil, err
	}
	if m.ID, err = res.LastInsertId(); err != nil {
		return nil, err
	}
	m.At = m.At.UTC().Truncate(time.Millisecond)
	m.CreatedAt = m.CreatedAt.Truncate(time.Millisecond)
	return &m, nil
}

const markerCols = `id, public_key, at, kind, label, note, readings, created_by, created_at`

func scanMarker(row interface{ Scan(...any) error }) (*Marker, error) {
	var m Marker
	var at, created int64
	var readings sql.NullString
	var by sql.NullInt64
	err := row.Scan(&m.ID, &m.PublicKey, &at, &m.Kind, &m.Label, &m.Note, &readings, &by, &created)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	m.At, m.CreatedAt = time.UnixMilli(at).UTC(), time.UnixMilli(created).UTC()
	if readings.Valid {
		m.Readings = json.RawMessage(readings.String)
	}
	if by.Valid {
		m.CreatedBy = &by.Int64
	}
	return &m, nil
}

// ListMarkers returns a node's markers, oldest first. A zero from or to leaves
// that end open; both ends are inclusive.
func (s *Store) ListMarkers(ctx context.Context, key string, from, to time.Time) ([]Marker, error) {
	q, args := `SELECT `+markerCols+` FROM node_markers WHERE public_key = ?`, []any{strings.ToLower(key)}
	if !from.IsZero() {
		q += ` AND at >= ?`
		args = append(args, from.UnixMilli())
	}
	if !to.IsZero() {
		q += ` AND at <= ?`
		args = append(args, to.UnixMilli())
	}
	rows, err := s.DB.QueryContext(ctx, q+` ORDER BY at, id LIMIT 1000`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Marker{}
	for rows.Next() {
		m, err := scanMarker(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *m)
	}
	return out, rows.Err()
}

// MarkerByID loads a marker that belongs to key.
func (s *Store) MarkerByID(ctx context.Context, key string, id int64) (*Marker, error) {
	return scanMarker(s.DB.QueryRowContext(ctx, `SELECT `+markerCols+` FROM node_markers WHERE id = ? AND public_key = ?`, id, strings.ToLower(key)))
}

// UpdateMarker applies p to a marker that belongs to key.
func (s *Store) UpdateMarker(ctx context.Context, key string, id int64, p MarkerPatch) (*Marker, error) {
	m, err := s.MarkerByID(ctx, key, id)
	if err != nil {
		return nil, err
	}
	if p.At != nil {
		m.At = p.At.UTC().Truncate(time.Millisecond)
	}
	if p.Kind != nil {
		if err := validKind(*p.Kind); err != nil {
			return nil, err
		}
		m.Kind = *p.Kind
	}
	if p.Label != nil {
		if m.Label, err = cleanLabel(*p.Label); err != nil {
			return nil, err
		}
	}
	if p.Note != nil {
		if err := validNote(*p.Note); err != nil {
			return nil, err
		}
		m.Note = *p.Note
	}
	if _, err := s.DB.ExecContext(ctx, `UPDATE node_markers SET at = ?, kind = ?, label = ?, note = ? WHERE id = ? AND public_key = ?`,
		m.At.UnixMilli(), m.Kind, m.Label, m.Note, id, m.PublicKey); err != nil {
		return nil, err
	}
	return m, nil
}

// DeleteMarker removes a marker that belongs to key.
func (s *Store) DeleteMarker(ctx context.Context, key string, id int64) error {
	res, err := s.DB.ExecContext(ctx, `DELETE FROM node_markers WHERE id = ? AND public_key = ?`, id, strings.ToLower(key))
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}
