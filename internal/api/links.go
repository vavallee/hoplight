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
// Source "trace": a trace from the companion. A trace path [h1..hn] visits
// the nodes companion, h1..hn and ends back at the companion; SNRs[i] is the
// SNR at which the next node heard the previous one. A sample is one segment
// (two adjacent nodes) that has the repeater at one end. Peer is the other end
// ("" for the companion). TX is the SNR the peer heard the repeater at, RX the
// SNR the repeater heard the peer at; either is absent when the trace did not
// cover that direction. A failed trace has OK false and no SNRs, and gives one
// sample for the segment into the repeater.
//
// Route is how the trace reached the repeater: "direct" when no relay came
// before it (the repeater is the first hop), "remote" when it went through the
// relays listed in Via, in order, so a remote sample is a link of a repeater
// reached through relays. Neighbour-table samples are "direct" with no relays:
// a neighbour is by definition one radio hop away. From and To are the segment's
// endpoints: "companion", the repeater's key, or a node's key (its hash when no
// single known node matches). For traces they are in path order, for
// neighbours the neighbour is From and the repeater To.
type LinkSample struct {
	TS     int64    `json:"ts"`
	Peer   string   `json:"peer"` // full key when one known node matches, else the prefix; "" for the companion
	Source string   `json:"source"`
	OK     bool     `json:"ok"`
	TX     *float64 `json:"tx_snr,omitempty"`
	RX     *float64 `json:"rx_snr,omitempty"`
	Route  string   `json:"route"` // "direct" or "remote"
	Via    []string `json:"via"`   // relays before the repeater, in order; [] when direct
	From   string   `json:"from"`
	To     string   `json:"to"`
	// SF is the spreading factor the radio used when the sample was recorded
	// (the companion's, for a trace; the one in force when HopLight fetched the
	// snapshot, for a neighbour table), so a margin uses the factor in force
	// then. Null for samples recorded before it was stored.
	SF *int `json:"sf"`
}

// Link sample routes.
const (
	linkDirect = "direct"
	linkRemote = "remote"
	linkCompn  = "companion"
)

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
	// The same neighbour arrives as a 1-, 2- or 4-byte trace hash or as a
	// neighbour-table prefix; name it by its full key when exactly one known
	// node matches, so it is one peer everywhere.
	canon := map[string]string{}
	peer := func(p string) string {
		p = strings.ToLower(p)
		if c, ok := canon[p]; ok {
			return c
		}
		c := p
		if cs, err := st.ContactsByPrefix(ctx, p); err == nil && len(cs) == 1 {
			c = cs[0].PublicKey
		}
		canon[p] = c
		return c
	}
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
		pk := peer(n.Neighbor)
		id := pk + "@" + strconv.FormatInt(ts/60000, 10)
		if seen[id] || ts < since {
			continue
		}
		seen[id] = true
		out = append(out, LinkSample{TS: ts, Peer: pk, Source: "neighbours", OK: true, RX: n.SNR,
			Route: linkDirect, Via: []string{}, From: pk, To: key, SF: n.SF})
	}
	ts, err := st.TracesSince(ctx, since, 0)
	if err != nil {
		return nil, err
	}
	for _, t := range ts {
		out = append(out, traceLinks(key, t, peer)...)
	}
	return out, nil
}

// traceLinks turns one trace into the samples for repeater key.
func traceLinks(key string, t store.TraceRecord, peer func(string) string) []LinkSample {
	is := func(h string) bool { return h != "" && strings.HasPrefix(key, strings.ToLower(h)) }
	p := t.Path
	direct := func(peerKey, from, to string) LinkSample {
		return LinkSample{TS: t.TS, Peer: peerKey, Source: "trace", OK: t.OK, Route: linkDirect, Via: []string{}, From: from, To: to, SF: t.SF}
	}
	// The two shapes recognised before relays were: [R], my radio and R, and
	// [R, X, R], R and its neighbour X. They keep their samples exactly.
	switch {
	case len(p) == 1 && is(p[0]):
		l := direct("", linkCompn, key)
		if t.OK && len(t.SNRs) >= 2 {
			l.RX, l.TX = &t.SNRs[0], &t.SNRs[1]
		}
		return []LinkSample{l}
	case len(p) == 3 && is(p[0]) && is(p[2]) && !is(p[1]):
		pk := peer(p[1])
		l := direct(pk, key, pk)
		if t.OK && len(t.SNRs) >= 3 {
			l.TX, l.RX = &t.SNRs[1], &t.SNRs[2]
		}
		return []LinkSample{l}
	}

	// Any other path: node 0 and node len+1 are the companion, node i is p[i-1].
	// Hop j goes from node j to node j+1 and its SNR is SNRs[j].
	n := len(p)
	first := -1
	for i, h := range p {
		if is(h) {
			first = i
			break
		}
	}
	if first < 0 {
		return nil
	}
	ident := func(i int) string { // i in 0..n+1
		switch {
		case i == 0 || i == n+1:
			return linkCompn
		case is(p[i-1]):
			return key
		}
		return peer(p[i-1])
	}
	route, via := linkDirect, []string{}
	if first > 0 {
		route = linkRemote
		for _, h := range p[:first] {
			via = append(via, peer(h))
		}
	}
	sample := func(other, from, to string) LinkSample {
		pk := other
		if pk == linkCompn {
			pk = ""
		}
		return LinkSample{TS: t.TS, Peer: pk, Source: "trace", OK: t.OK, Route: route, Via: via, From: from, To: to, SF: t.SF}
	}
	if !t.OK {
		// A failed trace does not say which hop failed: report it against the
		// segment into the repeater.
		return []LinkSample{sample(ident(first), ident(first), key)}
	}
	haveSNR := len(t.SNRs) >= n+1
	type seg struct {
		l          LinkSample
		tx, rx     *float64
		txOK, rxOK bool
	}
	var segs []*seg
	byPeer := map[string]*seg{}
	for j := 0; j <= n; j++ {
		a, b := ident(j), ident(j+1)
		if a != key && b != key || a == b {
			continue
		}
		other, towardR := a, true // hop from the peer to the repeater: the repeater heard it
		if a == key {
			other, towardR = b, false
		}
		sg := byPeer[other]
		if sg == nil {
			sg = &seg{l: sample(other, a, b)}
			byPeer[other] = sg
			segs = append(segs, sg)
		}
		if !haveSNR {
			continue
		}
		switch {
		case towardR && !sg.rxOK:
			sg.rx, sg.rxOK = &t.SNRs[j], true
		case !towardR && !sg.txOK:
			sg.tx, sg.txOK = &t.SNRs[j], true
		}
	}
	out := make([]LinkSample, 0, len(segs))
	for _, sg := range segs {
		sg.l.TX, sg.l.RX = sg.tx, sg.rx
		out = append(out, sg.l)
	}
	return out
}
