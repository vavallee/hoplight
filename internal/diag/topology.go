// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package diag

import (
	"context"
	"sort"
	"strings"

	"github.com/vavallee/hoplight/internal/hops"
	"github.com/vavallee/hoplight/internal/store"
)

// TopoNode is a graph vertex.
type TopoNode struct {
	ID       string   `json:"id"` // full key, or "?<prefix>" for unresolved hops
	Name     string   `json:"name"`
	Type     string   `json:"type"`
	Lat      *float64 `json:"lat,omitempty"`
	Lon      *float64 `json:"lon,omitempty"`
	LastSeen int64    `json:"last_seen"`
	Self     bool     `json:"self,omitempty"`
	Resolved bool     `json:"resolved"`
	Degree   int      `json:"degree"`
	// Relayed counts advert observations this node relayed.
	Relayed int `json:"relayed"`
}

// TopoEdge is an undirected link inferred from observations.
type TopoEdge struct {
	Source    string   `json:"source"`
	Target    string   `json:"target"`
	Count     int      `json:"count"`
	LastSeen  int64    `json:"last_seen"` // ms
	SNR       *float64 `json:"snr,omitempty"`
	Sources   []string `json:"sources"` // advert | neighbor | trace | direct
	Ambiguous bool     `json:"ambiguous,omitempty"`
	snrTS     int64
}

// Topology is the inferred mesh graph.
type Topology struct {
	Nodes []TopoNode `json:"nodes"`
	Edges []TopoEdge `json:"edges"`
	// AmbiguousPrefixes maps a hop prefix to the candidate keys it could be.
	AmbiguousPrefixes map[string][]string `json:"ambiguous_prefixes"`
}

// BuildTopology infers the mesh graph from advert paths, neighbour tables
// and traces since sinceMS. selfKey is the companion's public key.
func BuildTopology(ctx context.Context, st *store.Store, res *hops.Resolver, selfKey, selfName string, sinceMS int64) (*Topology, error) {
	contacts, err := st.ListContacts(ctx, store.ContactFilter{})
	if err != nil {
		return nil, err
	}
	nodes := map[string]*TopoNode{}
	for _, c := range contacts {
		nodes[c.PublicKey] = &TopoNode{ID: c.PublicKey, Name: c.Name, Type: c.TypeName, Lat: c.Lat, Lon: c.Lon, LastSeen: c.LastSeen, Resolved: true}
	}
	selfKey = strings.ToLower(selfKey)
	if selfKey != "" {
		nodes[selfKey] = &TopoNode{ID: selfKey, Name: selfName, Type: "companion", Self: true, Resolved: true}
	}
	edges := map[[2]string]*TopoEdge{}
	ambiguous := map[string][]string{}
	add := func(a, b, source string, ts int64, snr *float64, amb bool) {
		if a == b || a == "" || b == "" {
			return
		}
		for _, id := range []string{a, b} {
			if _, ok := nodes[id]; !ok && strings.HasPrefix(id, "?") {
				nodes[id] = &TopoNode{ID: id, Name: strings.TrimPrefix(id, "?"), Type: "unknown"}
			}
		}
		if _, ok := nodes[a]; !ok {
			return
		}
		if _, ok := nodes[b]; !ok {
			return
		}
		k := [2]string{a, b}
		if b < a {
			k = [2]string{b, a}
		}
		e, ok := edges[k]
		if !ok {
			e = &TopoEdge{Source: k[0], Target: k[1]}
			edges[k] = e
		}
		e.Count++
		if snr != nil && (e.SNR == nil || ts >= e.snrTS) {
			v := *snr
			e.SNR, e.snrTS = &v, ts
		}
		e.LastSeen = max(e.LastSeen, ts)
		e.Ambiguous = e.Ambiguous || amb
		if !contains(e.Sources, source) {
			e.Sources = append(e.Sources, source)
		}
	}
	// vertex turns a resolved hop into a node id.
	vertex := func(h store.PathHop) (string, bool) {
		if h.Key == "" {
			return "?" + h.Hash, false
		}
		if len(h.Candidates) == 0 {
			return h.Key, false
		}
		keys := make([]string, len(h.Candidates))
		for i, c := range h.Candidates {
			keys[i] = c.Key
		}
		ambiguous[h.Hash] = keys
		return h.Key, true
	}

	// Advert paths: origin -> h1 -> ... -> hn -> self.
	obs, err := st.AdvertObservations(ctx, sinceMS, "", 20000)
	if err != nil {
		return nil, err
	}
	for _, o := range obs {
		path := res.Path(store.SplitPath(o.Path, o.PathLen), o.PublicKey)
		prev, prevAmb := strings.ToLower(o.PublicKey), false
		for _, h := range path {
			id, amb := vertex(h)
			add(prev, id, "advert", o.HeardAt, nil, amb || prevAmb)
			if n := nodes[id]; n != nil {
				n.Relayed++
			}
			prev, prevAmb = id, amb
		}
		if selfKey != "" {
			src := "advert"
			var snr *float64
			if len(path) == 0 {
				src, snr = "direct", o.SNR
			}
			add(prev, selfKey, src, o.HeardAt, snr, prevAmb)
		}
	}

	// Neighbour tables (each entry is a link the repeater heard directly).
	ns, err := st.LatestNeighbors(ctx, "")
	if err != nil {
		return nil, err
	}
	for _, n := range ns {
		if n.TS < sinceMS {
			continue
		}
		id := n.Neighbor
		amb := false
		if len(id) < 64 {
			id, amb = vertex(res.Neighbour(id, n.RepeaterKey))
		}
		add(n.RepeaterKey, id, "neighbor", n.TS, n.SNR, amb)
	}

	// Successful traces: self -> h1 -> ... -> hn (SNR i = as heard by hop i).
	trs, err := st.ListTraces(ctx, 1000, 0)
	if err != nil {
		return nil, err
	}
	for _, t := range trs {
		if !t.OK || t.TS < sinceMS || selfKey == "" {
			continue
		}
		prev, prevAmb := selfKey, false
		for i, h := range res.Path(t.Path, "") {
			id, amb := vertex(h)
			var snr *float64
			if i < len(t.SNRs) {
				v := t.SNRs[i]
				snr = &v
			}
			add(prev, id, "trace", t.TS, snr, amb || prevAmb)
			prev, prevAmb = id, amb
		}
	}

	out := &Topology{Nodes: []TopoNode{}, Edges: []TopoEdge{}, AmbiguousPrefixes: ambiguous}
	for _, e := range edges {
		nodes[e.Source].Degree++
		nodes[e.Target].Degree++
		out.Edges = append(out.Edges, *e)
	}
	for _, n := range nodes {
		// Keep isolated nodes only if heard in the window, so the graph is
		// not dominated by stale contacts.
		if n.Degree == 0 && !n.Self && n.LastSeen*1000 < sinceMS {
			continue
		}
		out.Nodes = append(out.Nodes, *n)
	}
	sort.Slice(out.Nodes, func(i, j int) bool { return out.Nodes[i].ID < out.Nodes[j].ID })
	sort.Slice(out.Edges, func(i, j int) bool {
		if out.Edges[i].Source != out.Edges[j].Source {
			return out.Edges[i].Source < out.Edges[j].Source
		}
		return out.Edges[i].Target < out.Edges[j].Target
	})
	return out, nil
}

func contains(xs []string, s string) bool {
	for _, x := range xs {
		if x == s {
			return true
		}
	}
	return false
}
