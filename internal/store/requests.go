// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package store

import (
	"context"
	"strings"
	"time"
)

// RecordRequest stores one request HopLight sent to a node: its kind (one of
// ReplyKinds), when it was sent, and whether the node answered. userID is the
// user who asked, nil for the poller and diagnostic runs started by no one.
func (s *Store) RecordRequest(ctx context.Context, key, kind string, at time.Time, answered bool, userID *int64) error {
	var uid any
	if userID != nil {
		uid = *userID
	}
	_, err := s.DB.ExecContext(ctx, `INSERT INTO node_requests(public_key, kind, at, answered, user_id) VALUES (?,?,?,?,?)`,
		strings.ToLower(key), kind, at.UnixMilli(), answered, uid)
	return err
}

// RequestSummary is what the request log says about one node.
type RequestSummary struct {
	// LastAttemptAt is the latest request of any kind, answered or not (ms).
	LastAttemptAt int64
	// LastAnswered is, per kind, the time (ms) of the latest answered request.
	LastAnswered map[string]int64
	// Unanswered holds the times (ms, oldest first) of unanswered requests
	// sent after the node's latest answered request. Earlier ones are not
	// listed: no caller counts attempts from before a reply.
	Unanswered []int64
}

// RequestSummaries returns the request log condensed per node. An empty key
// returns every node that has a row; otherwise only that node (and nothing for
// a node with no rows).
func (s *Store) RequestSummaries(ctx context.Context, key string) (map[string]*RequestSummary, error) {
	out := map[string]*RequestSummary{}
	get := func(k string) *RequestSummary {
		r := out[k]
		if r == nil {
			r = &RequestSummary{LastAnswered: map[string]int64{}}
			out[k] = r
		}
		return r
	}
	where, args := "", []any(nil)
	if key != "" {
		where, args = ` WHERE public_key = ?`, []any{strings.ToLower(key)}
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT public_key, kind, answered, MAX(at) FROM node_requests`+where+` GROUP BY public_key, kind, answered`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var k, kind string
		var ok bool
		var at int64
		if err := rows.Scan(&k, &kind, &ok, &at); err != nil {
			return nil, err
		}
		r := get(k)
		r.LastAttemptAt = max(r.LastAttemptAt, at)
		if ok {
			r.LastAnswered[kind] = at
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	rows, err = s.DB.QueryContext(ctx, `SELECT public_key, at FROM node_requests r WHERE answered = 0`+
		strings.Replace(where, " WHERE", " AND", 1)+
		` AND at > COALESCE((SELECT MAX(at) FROM node_requests a WHERE a.public_key = r.public_key AND a.answered = 1), 0) ORDER BY at, id`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var k string
		var at int64
		if err := rows.Scan(&k, &at); err != nil {
			return nil, err
		}
		r := get(k)
		r.Unanswered = append(r.Unanswered, at)
	}
	return out, rows.Err()
}
