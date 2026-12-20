// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package store

import (
	"context"
	"database/sql"
	"errors"
	"strings"
)

// ContactPath is one stretch of time during which the stored out path to a
// contact stayed the same.
type ContactPath struct {
	PublicKey string `json:"public_key"`
	// PathLen is the radio's encoding (hop count in the low 6 bits, hash size
	// minus 1 above them); -1 means no stored route, so packets are flooded.
	PathLen int `json:"path_len"`
	// Path is the hops as concatenated hex, first relay out of this radio first.
	Path string `json:"path"`
	// Hops is the relay count, -1 for flood; HashSize the bytes per hop.
	Hops     int `json:"hops"`
	HashSize int `json:"hash_size"`
	// FirstSeen and LastSeen (ms) are when this path was first stored and
	// last read back; Until (ms) is when the next path replaced it, null
	// for the current one.
	FirstSeen int64  `json:"first_seen"`
	LastSeen  int64  `json:"last_seen"`
	Until     *int64 `json:"until"`
	// HeardHops is the hop count of the latest packet heard from the node
	// while this path was stored, HeardCount how many packets were counted.
	HeardHops  *int `json:"heard_hops"`
	HeardCount int  `json:"heard_count"`
}

// normalisePath maps the radio's "unknown route" encodings to -1.
func normalisePath(pathLen int, path string) (int, string) {
	if pathLen < 0 || pathLen == 0xff {
		return -1, ""
	}
	return pathLen, strings.ToLower(path)
}

func (p *ContactPath) derive() {
	if p.PathLen < 0 {
		p.Hops, p.HashSize = -1, 1
		return
	}
	p.Hops, p.HashSize = p.PathLen&0x3f, p.PathLen>>6+1
}

// recordContactPath notes that the stored out path to key is (pathLen, path)
// at atMS. An unchanged path only moves last_seen. A node with no stored route
// and no earlier row has nothing to record.
func (s *Store) recordContactPath(ctx context.Context, key string, pathLen int, path string, atMS int64) error {
	pathLen, path = normalisePath(pathLen, path)
	key = strings.ToLower(key)
	var id int64
	var curLen int
	var curPath string
	err := s.DB.QueryRowContext(ctx, `SELECT id, path_len, path FROM contact_paths WHERE public_key = ? ORDER BY first_seen DESC, id DESC LIMIT 1`, key).Scan(&id, &curLen, &curPath)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		if pathLen < 0 {
			return nil
		}
	case err != nil:
		return err
	case curLen == pathLen && curPath == path:
		_, err = s.DB.ExecContext(ctx, `UPDATE contact_paths SET last_seen = MAX(last_seen, ?) WHERE id = ?`, atMS, id)
		return err
	}
	_, err = s.DB.ExecContext(ctx, `INSERT INTO contact_paths(public_key, path_len, path, first_seen, last_seen) VALUES (?,?,?,?,?)`, key, pathLen, path, atMS, atMS)
	return err
}

// notePacketHops counts a packet heard from key with the given hop count
// against the path currently stored for it, if any row exists.
func (s *Store) notePacketHops(ctx context.Context, key string, hops int, atMS int64) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE contact_paths SET heard_hops = ?, heard_count = heard_count + 1, last_seen = MAX(last_seen, ?)
		WHERE id = (SELECT id FROM contact_paths WHERE public_key = ? ORDER BY first_seen DESC, id DESC LIMIT 1)`, hops, atMS, strings.ToLower(key))
	return err
}

// ContactPaths returns the paths stored for key that were in use at some time
// within [fromMS, toMS], oldest first. A zero bound is open. A path counts as in
// use from when it was first stored until the next one replaced it, and the
// current one until now.
func (s *Store) ContactPaths(ctx context.Context, key string, fromMS, toMS int64) ([]ContactPath, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT public_key, path_len, path, first_seen, last_seen, heard_hops, heard_count
		FROM contact_paths WHERE public_key = ? ORDER BY first_seen, id`, strings.ToLower(key))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var all []ContactPath
	for rows.Next() {
		var p ContactPath
		var heard sql.NullInt64
		if err := rows.Scan(&p.PublicKey, &p.PathLen, &p.Path, &p.FirstSeen, &p.LastSeen, &heard, &p.HeardCount); err != nil {
			return nil, err
		}
		if heard.Valid {
			v := int(heard.Int64)
			p.HeardHops = &v
		}
		p.derive()
		all = append(all, p)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	nowMS := now().UnixMilli()
	out := []ContactPath{}
	for i := range all {
		end := max(nowMS, all[i].LastSeen)
		if i+1 < len(all) {
			u := all[i+1].FirstSeen
			all[i].Until, end = &u, u
		}
		if (fromMS > 0 && end < fromMS) || (toMS > 0 && all[i].FirstSeen > toMS) {
			continue
		}
		out = append(out, all[i])
	}
	return out, nil
}

func nowMS() int64 { return now().UnixMilli() }
