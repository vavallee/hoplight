// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package store

import (
	"context"
	"encoding/json"
	"strings"
)

// Candidate is one node a path hash could stand for.
type Candidate struct {
	Key  string `json:"key"`
	Name string `json:"name"`
}

// PathHop is one relay of a packet path, resolved as well as the hash allows.
type PathHop struct {
	Hash string `json:"hash"`
	Key  string `json:"key,omitempty"`
	Name string `json:"name,omitempty"`
	// By says how Key was chosen: unique, link, distance, recent or unknown.
	By string `json:"by"`
	// Candidates lists every match when the hash fits more than one relay.
	Candidates []Candidate `json:"candidates,omitempty"`
}

// MessagePath is one copy of a message and the relays it came through.
type MessagePath struct {
	PacketID   int64     `json:"packet_id,omitempty"`
	ReceivedAt int64     `json:"received_at"`
	SNR        *float64  `json:"snr"`
	RSSI       *int      `json:"rssi"`
	Hops       []PathHop `json:"hops"`
}

// RawMessagePath is an unresolved MessagePath.
type RawMessagePath struct {
	PacketID   int64
	ReceivedAt int64
	SNR        *float64
	RSSI       *int
	Hashes     []string
}

// SplitPath splits a stored path: comma-separated hop hex, or (imported data)
// concatenated hex holding pathLen hops.
func SplitPath(path string, pathLen int) []string {
	path = strings.ToLower(strings.TrimSpace(path))
	if path == "" {
		return nil
	}
	if strings.Contains(path, ",") {
		return strings.Split(path, ",")
	}
	width := 2
	if pathLen > 0 && len(path)%pathLen == 0 {
		width = len(path) / pathLen
	}
	var out []string
	for i := 0; i+width <= len(path); i += width {
		out = append(out, path[i:i+width])
	}
	return out
}

type importedPath struct {
	Path       string   `json:"path"`
	PathLen    *int     `json:"path_len"`
	SNR        *float64 `json:"snr"`
	RSSI       *int     `json:"rssi"`
	ReceivedAt int64    `json:"received_at"` // seconds
}

// MessagePaths returns the copies of each message, oldest first: heard
// packets if any, else the paths recorded at import, else the single path on
// the message row. Only flood-routed packets carry the relays travelled.
func (s *Store) MessagePaths(ctx context.Context, ids []int64) (map[int64][]RawMessagePath, error) {
	out := map[int64][]RawMessagePath{}
	if len(ids) == 0 {
		return out, nil
	}
	ph := strings.TrimSuffix(strings.Repeat("?,", len(ids)), ",")
	args := make([]any, len(ids))
	for i, id := range ids {
		args[i] = id
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT message_id, id, received_at, snr, rssi, path, path_len FROM packets
		WHERE message_id IN (`+ph+`) AND route_type IN (0, 1) ORDER BY id`, args...) //nolint:gosec // placeholders only
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var mid int64
		var p RawMessagePath
		var path string
		var pathLen int
		if err := rows.Scan(&mid, &p.PacketID, &p.ReceivedAt, &p.SNR, &p.RSSI, &path, &pathLen); err != nil {
			return nil, err
		}
		p.Hashes = SplitPath(path, pathLen)
		out[mid] = append(out[mid], p)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	fallback, err := s.DB.QueryContext(ctx, `SELECT id, received_at, snr, rssi, path, COALESCE(path_len, -1), imported_paths FROM messages WHERE id IN (`+ph+`)`, args...) //nolint:gosec // placeholders only
	if err != nil {
		return nil, err
	}
	defer fallback.Close()
	for fallback.Next() {
		var id int64
		var own RawMessagePath
		var path, imported string
		var pathLen int
		if err := fallback.Scan(&id, &own.ReceivedAt, &own.SNR, &own.RSSI, &path, &pathLen, &imported); err != nil {
			return nil, err
		}
		var ps []importedPath
		_ = json.Unmarshal([]byte(imported), &ps)
		var old []RawMessagePath
		for _, p := range ps {
			n := -1
			if p.PathLen != nil {
				n = *p.PathLen
			}
			old = append(old, RawMessagePath{ReceivedAt: p.ReceivedAt * 1000, SNR: p.SNR, RSSI: p.RSSI, Hashes: SplitPath(p.Path, n)})
		}
		// Imported copies precede anything heard since.
		out[id] = append(old, out[id]...)
		if len(out[id]) == 0 && path != "" {
			own.Hashes = SplitPath(path, pathLen)
			out[id] = []RawMessagePath{own}
		}
	}
	return out, fallback.Err()
}

// SetImportedPaths records all paths of an imported message.
func (s *Store) SetImportedPaths(ctx context.Context, dedupe, paths string) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE messages SET imported_paths = ? WHERE dedupe_key = ? AND imported_paths = ''`, paths, dedupe)
	return err
}

// LinkedMessage returns the message an earlier copy of a packet was linked to.
func (s *Store) LinkedMessage(ctx context.Context, hash string, sinceMS int64) (int64, bool) {
	var id int64
	err := s.DB.QueryRowContext(ctx, `SELECT message_id FROM packets WHERE hash = ? AND received_at >= ? AND message_id IS NOT NULL LIMIT 1`, hash, sinceMS).Scan(&id)
	return id, err == nil
}

// LinkDMPacket attaches the heard copies of a received direct message. Their
// content is encrypted end to end, so they are matched on the one-byte source
// and destination hashes, hop count and arrival time.
func (s *Store) LinkDMPacket(ctx context.Context, messageID int64, src, dst string, hops int, sinceMS int64) error {
	var hash string
	err := s.DB.QueryRowContext(ctx, `SELECT hash FROM packets WHERE payload_type = 2 AND route_type IN (0, 1) AND src_hash = ? AND dst_hash = ?
		AND path_len = ? AND received_at >= ? AND message_id IS NULL ORDER BY id DESC LIMIT 1`, src, dst, hops, sinceMS).Scan(&hash)
	if err != nil {
		return nil //nolint:nilerr // no copy was heard
	}
	_, err = s.DB.ExecContext(ctx, `UPDATE packets SET message_id = ? WHERE hash = ? AND received_at >= ?`, messageID, hash, sinceMS)
	return err
}

// RecentOutgoingDM finds the direct message we most recently sent to the one
// contact whose key starts with dst. It reports false if several contacts do.
func (s *Store) RecentOutgoingDM(ctx context.Context, dst string, sinceMS int64) (int64, bool) {
	var id int64
	var conversations int
	err := s.DB.QueryRowContext(ctx, `SELECT COALESCE(MAX(id), 0), COUNT(DISTINCT conversation) FROM messages
		WHERE kind = 'dm' AND direction = 'out' AND received_at >= ? AND substr(conversation, 1, ?) = ?`, sinceMS, len(dst), dst).Scan(&id, &conversations)
	return id, err == nil && conversations == 1
}
