// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package store

import "context"

// Reception is the part of a stored packet used for link analysis.
type Reception struct {
	ReceivedAt  int64
	SNR         *float64
	RSSI        *int
	Hash        string
	RouteType   int
	PayloadType int
	PathLen     int
	Path        string
	Decrypted   bool
	Raw         []byte // adverts only
}

// Receptions calls fn for packets heard since sinceMS, oldest first, up to the
// newest limit.
func (s *Store) Receptions(ctx context.Context, sinceMS int64, limit int, fn func(Reception)) error {
	rows, err := s.DB.QueryContext(ctx, `SELECT received_at, snr, rssi, hash, route_type, payload_type, path_len, path, decrypted,
			CASE WHEN payload_type = 4 AND path_len = 0 THEN raw END
		FROM (SELECT * FROM packets WHERE received_at >= ? AND payload_type >= 0 ORDER BY id DESC LIMIT ?) ORDER BY id`, sinceMS, limit)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var r Reception
		if err := rows.Scan(&r.ReceivedAt, &r.SNR, &r.RSSI, &r.Hash, &r.RouteType, &r.PayloadType, &r.PathLen, &r.Path, &r.Decrypted, &r.Raw); err != nil {
			return err
		}
		fn(r)
	}
	return rows.Err()
}

// Echo is one flood packet this radio heard more than once.
type Echo struct {
	Hash        string `json:"hash"`
	PacketID    int64  `json:"packet_id"` // the first copy
	FirstAt     int64  `json:"first_at"`  // ms
	SpreadMS    int64  `json:"spread_ms"`
	Copies      int    `json:"copies"`
	Paths       int    `json:"paths"` // distinct relay paths
	PayloadType int    `json:"payload_type"`
	Summary     string `json:"summary"`
}

// echoWindowMS separates rebroadcasts of one packet from a later, identical one.
const echoWindowMS = 5 * 60 * 1000

// Echoes lists the flood packets heard more than once since sinceMS, newest first.
func (s *Store) Echoes(ctx context.Context, sinceMS int64, limit int) ([]Echo, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT hash, MIN(id), MIN(received_at), MAX(received_at) - MIN(received_at), COUNT(*),
			COUNT(DISTINCT path), MAX(payload_type), MAX(summary)
		FROM packets WHERE received_at >= ? AND payload_type >= 0 AND route_type IN (0, 1)
		GROUP BY hash HAVING COUNT(*) > 1 AND MAX(received_at) - MIN(received_at) <= ?
		ORDER BY MIN(id) DESC LIMIT ?`, sinceMS, echoWindowMS, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Echo{}
	for rows.Next() {
		var e Echo
		if err := rows.Scan(&e.Hash, &e.PacketID, &e.FirstAt, &e.SpreadMS, &e.Copies, &e.Paths, &e.PayloadType, &e.Summary); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, rows.Err()
}
