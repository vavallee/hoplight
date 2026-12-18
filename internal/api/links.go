// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package api

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/vavallee/hoplight/internal/store"
)

// LinkSample is one measurement of a repeater's link to another node.
//
// Source "neighbours": the repeater's neighbour table. RX is the SNR at which
// the repeater last heard the neighbour, and TS is when it heard it (the
// snapshot time minus heard_secs_ago), so repeated snapshots of the same
// hearing collapse to one sample.
//
// Source "trace": a trace from the companion through the repeater. For a
// path [R] the peer is the companion: TX is the SNR the companion heard the
// repeater at, RX the SNR the repeater heard the companion at. For a path
// [R, X, R] the peer is X: TX is the SNR X heard the repeater at, RX the SNR
// the repeater heard X at. A failed trace has OK false and no SNRs.
type LinkSample struct {
	TS     int64    `json:"ts"`
	Peer   string   `json:"peer"` // key prefix; "" for the companion
	Source string   `json:"source"`
	OK     bool     `json:"ok"`
	TX     *float64 `json:"tx_snr,omitempty"`
	RX     *float64 `json:"rx_snr,omitempty"`
}

func (s *Server) contactLinks(w http.ResponseWriter, r *http.Request) {
	k, ok := keyParam(w, r)
	if !ok {
		return
	}
	since := sinceParam(r, 7*24*time.Hour)
	out, err := repeaterLinks(r.Context(), s.store, k, since)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func repeaterLinks(ctx context.Context, st *store.Store, key string, since int64) ([]LinkSample, error) {
	key = strings.ToLower(key)
	out := []LinkSample{}
	ns, err := st.NeighborHistory(ctx, key, since)
	if err != nil {
		return nil, err
	}
	seen := map[string]bool{}
	for _, n := range ns {
		if n.SNR == nil {
			continue
		}
		ts := n.TS
		if n.HeardSecsAgo != nil {
			ts -= *n.HeardSecsAgo * 1000
		}
		// A neighbour heard once and reported by several snapshots differs
		// only by rounding of heard_secs_ago; collapse within a minute.
		id := n.Neighbor + "@" + strconv.FormatInt(ts/60000, 10)
		if seen[id] || ts < since {
			continue
		}
		seen[id] = true
		out = append(out, LinkSample{TS: ts, Peer: n.Neighbor, Source: "neighbours", OK: true, RX: n.SNR})
	}
	ts, err := st.TracesSince(ctx, since, 0)
	if err != nil {
		return nil, err
	}
	is := func(h string) bool { return h != "" && strings.HasPrefix(key, strings.ToLower(h)) }
	for _, t := range ts {
		p := t.Path
		switch {
		case len(p) == 1 && is(p[0]):
			l := LinkSample{TS: t.TS, Source: "trace", OK: t.OK}
			if t.OK && len(t.SNRs) >= 2 {
				l.RX, l.TX = &t.SNRs[0], &t.SNRs[1]
			}
			out = append(out, l)
		case len(p) == 3 && is(p[0]) && is(p[2]) && !is(p[1]):
			l := LinkSample{TS: t.TS, Peer: strings.ToLower(p[1]), Source: "trace", OK: t.OK}
			if t.OK && len(t.SNRs) >= 3 {
				l.TX, l.RX = &t.SNRs[1], &t.SNRs[2]
			}
			out = append(out, l)
		}
	}
	return out, nil
}
