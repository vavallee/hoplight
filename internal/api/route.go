// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package api

import (
	"context"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/vavallee/hoplight/internal/diag"
	"github.com/vavallee/hoplight/internal/hops"
	"github.com/vavallee/hoplight/internal/store"
)

// Route kinds: the values of diag.Reachability.Route.
const (
	routeDirect  = diag.RouteDirect
	routeRemote  = diag.RouteRemote
	routeUnknown = diag.RouteUnknown
)

// rangeParams reads the time range of a request: from and to, each an RFC 3339
// time or Unix milliseconds. A missing from falls back to ?since= (a duration
// or Unix ms, as on /links) and then to now minus def; def 0 leaves it open.
// A missing to is open (0).
func rangeParams(w http.ResponseWriter, r *http.Request, def time.Duration) (fromMS, toMS int64, ok bool) {
	parse := func(name string) (int64, bool, bool) {
		v := r.URL.Query().Get(name)
		if v == "" {
			return 0, false, true
		}
		if ms, err := strconv.ParseInt(v, 10, 64); err == nil && ms > 0 {
			return ms, true, true
		}
		t, err := time.Parse(time.RFC3339, v)
		if err != nil {
			writeError(w, http.StatusBadRequest, name+" must be an RFC 3339 time or Unix milliseconds")
			return 0, false, false
		}
		return t.UnixMilli(), true, true
	}
	from, have, ok := parse("from")
	if !ok {
		return 0, 0, false
	}
	to, _, ok := parse("to")
	if !ok {
		return 0, 0, false
	}
	switch {
	case have:
	case r.URL.Query().Get("since") != "" || def > 0:
		from = sinceParam(r, def)
	}
	return from, to, true
}

// RouteNode is one end of a hop of a route: my radio, a relay or the repeater.
type RouteNode struct {
	// Role is "companion" (my radio), "relay" or "repeater".
	Role string `json:"role"`
	// Hash is the relay's key hash as stored in the route; empty for the others.
	Hash string `json:"hash,omitempty"`
	Key  string `json:"key,omitempty"`
	Name string `json:"name,omitempty"`
	// By says how Key was chosen from Hash: unique, link, distance, recent or
	// unknown (hops.By*).
	By string `json:"by,omitempty"`
	// Ambiguous is true when the hash fits more than one known node, so Key
	// is the likeliest, not a certain, match; Candidates lists them all.
	Ambiguous  bool              `json:"ambiguous"`
	Candidates []store.Candidate `json:"candidates,omitempty"`
}

func relayNode(h store.PathHop) RouteNode {
	return RouteNode{Role: "relay", Hash: h.Hash, Key: h.Key, Name: h.Name, By: h.By,
		Ambiguous: h.By == hops.ByUnknown || len(h.Candidates) > 1, Candidates: h.Candidates}
}

// --- route history ----------------------------------------------------------

// RouteHistoryEntry is one stretch of time during which the stored route to a
// node stayed the same.
type RouteHistoryEntry struct {
	// Route is "direct" (0 relays), "remote", or "unknown" for no stored route
	// (packets to the node are flooded).
	Route    string `json:"route"`
	Hops     int    `json:"hops"` // relays; -1 when unknown
	HashSize int    `json:"hash_size"`
	// Path names the relays, first relay out of my radio first.
	Path      []store.PathHop `json:"path"`
	FirstSeen int64           `json:"first_seen"` // ms
	LastSeen  int64           `json:"last_seen"`  // ms, when it was last read back as stored
	// Until is when the next route replaced it (ms); null for the current one.
	Until *int64 `json:"until"`
	// HeardHops is the hop count of the latest packet heard from the node
	// while this route was stored; HeardCount how many packets were counted.
	HeardHops  *int `json:"heard_hops"`
	HeardCount int  `json:"heard_count"`
}

// RouteHistory is GET /contacts/{key}/route-history.
type RouteHistory struct {
	PublicKey string `json:"public_key"`
	From      int64  `json:"from"` // ms; 0 = from the first record
	To        int64  `json:"to"`   // ms; 0 = now
	// Changes counts the times the stored route changed inside the range.
	Changes int                 `json:"changes"`
	Routes  []RouteHistoryEntry `json:"routes"`
}

func routeKind(hops int) string {
	switch {
	case hops < 0:
		return routeUnknown
	case hops == 0:
		return routeDirect
	}
	return routeRemote
}

func (s *Server) contactRouteHistory(w http.ResponseWriter, r *http.Request) {
	k, ok := keyParam(w, r)
	if !ok {
		return
	}
	from, to, ok := rangeParams(w, r, 0)
	if !ok {
		return
	}
	ps, err := s.store.ContactPaths(r.Context(), k, from, to)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	res := s.radio.Resolver(r.Context())
	out := RouteHistory{PublicKey: k, From: from, To: to, Routes: []RouteHistoryEntry{}}
	for _, p := range ps {
		e := RouteHistoryEntry{Route: routeKind(p.Hops), Hops: p.Hops, HashSize: p.HashSize, Path: []store.PathHop{},
			FirstSeen: p.FirstSeen, LastSeen: p.LastSeen, Until: p.Until, HeardHops: p.HeardHops, HeardCount: p.HeardCount}
		if p.Hops > 0 {
			e.Path = diag.ResolveStoredPath(res, p.Path, p.HashSize, p.Hops, k)
		}
		out.Routes = append(out.Routes, e)
	}
	// Every returned route but the first replaced one that is also returned.
	out.Changes = max(0, len(out.Routes)-1)
	writeJSON(w, http.StatusOK, out)
}

// --- route segments ---------------------------------------------------------

// SegmentSample is one trace's reading of one hop of a route.
type SegmentSample struct {
	TS      int64 `json:"ts"` // ms
	TraceID int64 `json:"trace_id"`
	// FwdSNR is the SNR at which the hop's second node heard the first, that
	// is, towards the repeater; RevSNR the SNR at which the first heard the
	// second. Either is null when the trace did not cover that direction.
	FwdSNR *float64 `json:"fwd_snr"`
	RevSNR *float64 `json:"rev_snr"`
	Source string   `json:"source"` // "trace"
	// SF is the radio's spreading factor when the trace was recorded.
	SF *int `json:"sf"`
}

// RouteSegment is one radio hop of the route to a repeater.
type RouteSegment struct {
	Index   int             `json:"index"`
	From    RouteNode       `json:"from"`
	To      RouteNode       `json:"to"`
	Samples []SegmentSample `json:"samples"`
}

// RouteSegments is GET /contacts/{key}/route-segments: every hop of the route
// from my radio to the repeater with the readings of the traces that covered it.
type RouteSegments struct {
	PublicKey string `json:"public_key"`
	// Route is direct, remote or unknown. Source says where the nodes come
	// from: "out_path" (the stored route), "trace" (the relays of the newest
	// trace that went through some) or "none".
	Route  string `json:"route"`
	Source string `json:"source"`
	// Nodes runs from my radio through each relay to the repeater; Segments
	// has one entry per pair of neighbours.
	Nodes    []RouteNode    `json:"nodes"`
	Segments []RouteSegment `json:"segments"`
}

func (n RouteNode) matches(hash string) bool {
	hash = strings.ToLower(hash)
	switch {
	case hash == "":
		return false
	case n.Key != "":
		return strings.HasPrefix(n.Key, hash)
	case n.Hash != "":
		return strings.HasPrefix(n.Hash, hash) || strings.HasPrefix(hash, n.Hash)
	}
	return false
}

func (s *Server) contactRouteSegments(w http.ResponseWriter, r *http.Request) {
	k, ok := keyParam(w, r)
	if !ok {
		return
	}
	from, to, ok := rangeParams(w, r, 7*24*time.Hour)
	if !ok {
		return
	}
	reach, err := diag.ContactReachability(r.Context(), s.store, s.radio.Resolver(r.Context()), k, s.cfg.Radio.RepeaterPoll, time.Now())
	if err != nil {
		s.radioError(w, err)
		return
	}
	out, err := routeSegments(r.Context(), s.store, reach, from, to)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func routeSegments(ctx context.Context, st *store.Store, reach *diag.Reachability, from, to int64) (*RouteSegments, error) {
	key := reach.PublicKey
	out := &RouteSegments{PublicKey: key, Route: reach.Route, Source: "none", Nodes: []RouteNode{}, Segments: []RouteSegment{}}
	name := ""
	if c, err := st.ContactByKey(ctx, key); err == nil {
		name = c.Name
	}
	target := RouteNode{Role: "repeater", Key: key, Name: name, By: hops.ByUnique}
	me := RouteNode{Role: "companion"}
	trs, err := st.TracesSince(ctx, from, 0)
	if err != nil {
		return nil, err
	}
	if to > 0 {
		trs = trs[:sort.Search(len(trs), func(i int) bool { return trs[i].TS > to })]
	}

	var relays []RouteNode
	switch {
	case reach.RouteSource == "out_path" && reach.Route == routeDirect:
		out.Source = "out_path"
	case reach.RouteSource == "out_path":
		out.Source, out.Route = "out_path", routeRemote
		for _, h := range reach.Path {
			relays = append(relays, relayNode(h))
		}
	default:
		// No stored route: the relays of the newest trace that went through some.
		peer := func(p string) string {
			if cs, err := st.ContactsByPrefix(ctx, p); err == nil && len(cs) == 1 {
				return cs[0].PublicKey
			}
			return strings.ToLower(p)
		}
	newest:
		for i := len(trs) - 1; i >= 0; i-- {
			for _, l := range traceLinks(key, trs[i], peer) {
				if l.Route != linkRemote {
					continue
				}
				out.Source, out.Route = "trace", routeRemote
				for _, v := range l.Via {
					n := RouteNode{Role: "relay", Hash: v, Ambiguous: true, By: hops.ByUnknown}
					if len(v) == 64 {
						n.Hash, n.Key, n.Ambiguous, n.By = v[:2], v, false, hops.ByUnique
						if c, err := st.ContactByKey(ctx, v); err == nil {
							n.Name = c.Name
						}
					}
					relays = append(relays, n)
				}
				break newest
			}
		}
		if out.Source == "none" && reach.Route == routeRemote && reach.Hops != nil {
			// Only the hop count of the last packet is known: relays without names.
			for i := 0; i < *reach.Hops; i++ {
				relays = append(relays, RouteNode{Role: "relay", Ambiguous: true, By: hops.ByUnknown})
			}
		}
	}
	if out.Source == "none" && len(relays) == 0 && reach.Route != routeDirect && reach.Route != routeRemote {
		return out, nil // nothing known to draw
	}
	out.Nodes = append(append([]RouteNode{me}, relays...), target)
	for i := 0; i+1 < len(out.Nodes); i++ {
		out.Segments = append(out.Segments, RouteSegment{Index: i, From: out.Nodes[i], To: out.Nodes[i+1], Samples: []SegmentSample{}})
	}
	for _, t := range trs {
		if !t.OK || len(t.SNRs) < len(t.Path)+1 {
			continue
		}
		fwd, rev := traceHops(out.Nodes, t)
		for i := range out.Segments {
			if fwd[i] == nil && rev[i] == nil {
				continue
			}
			out.Segments[i].Samples = append(out.Segments[i].Samples, SegmentSample{TS: t.TS, TraceID: t.ID, FwdSNR: fwd[i], RevSNR: rev[i], Source: "trace", SF: t.SF})
		}
	}
	return out, nil
}

// traceHops reads what a trace measured on each hop of a route. The trace
// visits my radio, its hashes in order, and my radio again, and SNRs[j] is the
// SNR at which node j+1 heard node j. fwd[i] is the reading in the direction
// of the route's hop i (towards the repeater), rev[i] the opposite. A trace
// hash that fits more than one node of the route is not used.
func traceHops(nodes []RouteNode, t store.TraceRecord) (fwd, rev []*float64) {
	n := len(t.Path)
	at := make([]int, n+2) // route node index of each trace node; -1 none
	for i := range at {
		at[i] = -1
		hits := 0
		for m, rn := range nodes {
			var hit bool
			if i == 0 || i == n+1 {
				hit = rn.Role == "companion"
			} else {
				hit = rn.Role != "companion" && rn.matches(t.Path[i-1])
			}
			if hit {
				at[i] = m
				hits++
			}
		}
		if hits != 1 {
			at[i] = -1
		}
	}
	fwd, rev = make([]*float64, len(nodes)-1), make([]*float64, len(nodes)-1)
	for j := 0; j <= n; j++ {
		a, b := at[j], at[j+1]
		switch {
		case a < 0 || b < 0:
		case b == a+1 && fwd[a] == nil:
			v := t.SNRs[j]
			fwd[a] = &v
		case a == b+1 && rev[b] == nil:
			v := t.SNRs[j]
			rev[b] = &v
		}
	}
	return fwd, rev
}

// --- reached through --------------------------------------------------------

// ReachedVia is one kind of evidence that a node is reached through the
// repeater.
type ReachedVia struct {
	// Evidence is "out_path" (the node's stored route from my radio passes
	// the repeater) or "advert" (adverts from the node arrived through it).
	Evidence string `json:"evidence"`
	// Position is the repeater's place among the node's relays, 1 first, and
	// Of how many relays there are. For out_path it counts from my radio, for
	// advert from the node.
	Position int `json:"position"`
	Of       int `json:"of"`
	// Count is how many adverts (1 for the stored route) and LastSeen when the
	// newest was heard (ms; for the stored route, when it was last read).
	Count    int   `json:"count"`
	LastSeen int64 `json:"last_seen"`
	// Ambiguous is true when the hop's hash also fits another repeater, so
	// the evidence does not prove the path went through this one.
	Ambiguous bool `json:"ambiguous"`
}

// ReachedNode is a node that is reached through the repeater.
type ReachedNode struct {
	Key       string       `json:"key"`
	Name      string       `json:"name"`
	Type      int          `json:"type"`
	LastSeen  int64        `json:"last_seen"` // ms, newest evidence
	Count     int          `json:"count"`     // total over Via
	Ambiguous bool         `json:"ambiguous"` // every item of Via is ambiguous
	Via       []ReachedVia `json:"via"`
}

// ReachedThrough is GET /contacts/{key}/reached-through.
type ReachedThrough struct {
	PublicKey string        `json:"public_key"`
	Nodes     []ReachedNode `json:"nodes"`
}

// hopHit says whether hop h of a path is the repeater key, and whether that is
// uncertain: the hash fits other nodes too.
func hopHit(h store.PathHop, key string) (hit, ambiguous bool) {
	switch {
	case h.Key == key:
		return true, len(h.Candidates) > 1
	}
	for _, c := range h.Candidates {
		if c.Key == key {
			return true, true
		}
	}
	return false, false
}

func (s *Server) contactReachedThrough(w http.ResponseWriter, r *http.Request) {
	k, ok := keyParam(w, r)
	if !ok {
		return
	}
	from, to, ok := rangeParams(w, r, 7*24*time.Hour)
	if !ok {
		return
	}
	out, err := reachedThrough(r.Context(), s.store, s.radio.Resolver(r.Context()), k, from, to)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, out)
}

func reachedThrough(ctx context.Context, st *store.Store, res *hops.Resolver, key string, from, to int64) (*ReachedThrough, error) {
	byNode := map[string]*ReachedNode{}
	node := func(k string, c *store.Contact) *ReachedNode {
		n := byNode[k]
		if n == nil {
			n = &ReachedNode{Key: k, Via: []ReachedVia{}}
			if c != nil {
				n.Name, n.Type = c.Name, c.Type
			}
			byNode[k] = n
		}
		return n
	}
	contacts, err := st.ListContacts(ctx, store.ContactFilter{})
	if err != nil {
		return nil, err
	}
	byKey := map[string]store.Contact{}
	for _, c := range contacts {
		byKey[c.PublicKey] = c
	}

	// The stored routes of other nodes.
	for _, c := range contacts {
		if c.PublicKey == key || c.OutPathLen < 0 || c.OutPathLen == 0xff || c.OutPathLen&0x3f == 0 {
			continue
		}
		count, size := c.OutPathLen&0x3f, c.OutPathLen>>6+1
		path := diag.ResolveStoredPath(res, c.OutPath, size, count, c.PublicKey)
		for i, h := range path {
			hit, amb := hopHit(h, key)
			if !hit {
				continue
			}
			seen := c.LastSeen * 1000
			if ps, err := st.ContactPaths(ctx, c.PublicKey, 0, 0); err == nil && len(ps) > 0 {
				seen = max(seen, ps[len(ps)-1].LastSeen)
			}
			if (from > 0 && seen < from) || (to > 0 && seen > to) {
				continue
			}
			cc := c
			n := node(c.PublicKey, &cc)
			n.Via = append(n.Via, ReachedVia{Evidence: "out_path", Position: i + 1, Of: len(path), Count: 1, LastSeen: seen, Ambiguous: amb})
			break
		}
	}

	// Adverts heard through it.
	obs, err := st.AdvertObservations(ctx, from, "", 20000)
	if err != nil {
		return nil, err
	}
	type adv struct {
		via ReachedVia
	}
	adverts := map[string]*adv{}
	for _, o := range obs {
		if o.PublicKey == key || o.Path == "" || (to > 0 && o.HeardAt > to) {
			continue
		}
		hashes := store.SplitPath(o.Path, o.PathLen)
		path := res.Path(hashes, o.PublicKey)
		for i, h := range path {
			hit, amb := hopHit(h, key)
			if !hit {
				continue
			}
			// Group by node and by place, so a node heard through the repeater
			// from two positions shows both.
			id := o.PublicKey + "/" + strconv.Itoa(i+1) + "/" + strconv.Itoa(len(path))
			a := adverts[id]
			if a == nil {
				a = &adv{via: ReachedVia{Evidence: "advert", Position: i + 1, Of: len(path), Ambiguous: amb}}
				adverts[id] = a
			}
			a.via.Count++
			a.via.LastSeen = max(a.via.LastSeen, o.HeardAt)
			a.via.Ambiguous = a.via.Ambiguous && amb
			break
		}
	}
	for id, a := range adverts {
		k := id[:strings.Index(id, "/")]
		var c *store.Contact
		if cc, ok := byKey[k]; ok {
			c = &cc
		}
		n := node(k, c)
		n.Via = append(n.Via, a.via)
	}

	out := &ReachedThrough{PublicKey: key, Nodes: []ReachedNode{}}
	for _, n := range byNode {
		// The stored route first, then adverts by how often and how lately.
		sort.SliceStable(n.Via, func(i, j int) bool {
			a, b := n.Via[i], n.Via[j]
			if a.Evidence != b.Evidence {
				return a.Evidence == "out_path"
			}
			if a.Count != b.Count {
				return a.Count > b.Count
			}
			return a.LastSeen > b.LastSeen
		})
		n.Ambiguous = true
		for _, v := range n.Via {
			n.Count += v.Count
			n.LastSeen = max(n.LastSeen, v.LastSeen)
			n.Ambiguous = n.Ambiguous && v.Ambiguous
		}
		out.Nodes = append(out.Nodes, *n)
	}
	sort.Slice(out.Nodes, func(i, j int) bool {
		a, b := out.Nodes[i], out.Nodes[j]
		if a.LastSeen != b.LastSeen {
			return a.LastSeen > b.LastSeen
		}
		return a.Key < b.Key
	})
	return out, nil
}
