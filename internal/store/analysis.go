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
