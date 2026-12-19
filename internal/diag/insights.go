// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package diag

import (
	"context"
	"encoding/hex"
	"math"
	"sort"
	"strings"

	"github.com/vavallee/hoplight/internal/hops"
	"github.com/vavallee/hoplight/internal/store"
)

// --- coverage: who this radio hears with no relay ----------------------------

// HeardNode is one node whose own adverts this radio received.
type HeardNode struct {
	Key     string  `json:"key"`
	Name    string  `json:"name"`
	Type    string  `json:"type"`
	Lat     float64 `json:"lat"`
	Lon     float64 `json:"lon"`
	KM      float64 `json:"km"`
	Bearing float64 `json:"bearing"` // degrees clockwise from north
	Count   int     `json:"count"`
	AvgSNR  float64 `json:"avg_snr"`
	BestSNR float64 `json:"best_snr"`
	LastAt  int64   `json:"last_at"` // ms
}

// Coverage is what this radio hears directly, placed around it.
type Coverage struct {
	// HasPosition is false when this radio has no location to measure from.
	HasPosition bool        `json:"has_position"`
	Nodes       []HeardNode `json:"nodes"`
	// Unplaced counts nodes heard directly that advertise no usable position.
	Unplaced int `json:"unplaced"`
}

// distanceBearing returns the great-circle distance and initial bearing.
func distanceBearing(lat1, lon1, lat2, lon2 float64) (km, bearing float64) {
	const rad = math.Pi / 180
	p1, p2, dl := lat1*rad, lat2*rad, (lon2-lon1)*rad
	a := math.Pow(math.Sin((p2-p1)/2), 2) + math.Cos(p1)*math.Cos(p2)*math.Pow(math.Sin(dl/2), 2)
	km = 2 * 6371 * math.Asin(math.Min(1, math.Sqrt(a)))
	b := math.Atan2(math.Sin(dl)*math.Cos(p2), math.Cos(p1)*math.Sin(p2)-math.Sin(p1)*math.Cos(p2)*math.Cos(dl)) / rad
	return km, math.Mod(b+360, 360)
}

// BuildCoverage places the nodes heard with no relay since sinceMS. Positions
// further than maxKM are bad GPS data that no LoRa link reaches; those nodes
// count as unplaced.
func BuildCoverage(ctx context.Context, st *store.Store, self hops.Self, sinceMS int64, maxKM float64) (*Coverage, error) {
	contacts, err := st.ListContacts(ctx, store.ContactFilter{})
	if err != nil {
		return nil, err
	}
	byKey := map[string]store.Contact{}
	for _, c := range contacts {
		byKey[c.PublicKey] = c
	}
	obs, err := st.AdvertObservations(ctx, sinceMS, "", 20000)
	if err != nil {
		return nil, err
	}
	type agg struct {
		n, snrN   int
		sum, best float64
		last      int64
	}
	heard := map[string]*agg{}
	for _, o := range obs {
		if o.PathLen != 0 {
			continue
		}
		a := heard[o.PublicKey]
		if a == nil {
			a = &agg{best: math.Inf(-1)}
			heard[o.PublicKey] = a
		}
		a.n++
		a.last = max(a.last, o.HeardAt)
		if o.SNR != nil {
			a.snrN++
			a.sum += *o.SNR
			a.best = math.Max(a.best, *o.SNR)
		}
	}
	out := &Coverage{HasPosition: self.Lat != 0 || self.Lon != 0, Nodes: []HeardNode{}}
	for key, a := range heard {
		c := byKey[key]
		if c.Lat == nil || c.Lon == nil || (*c.Lat == 0 && *c.Lon == 0) || a.snrN == 0 {
			out.Unplaced++
			continue
		}
		if !out.HasPosition {
			continue
		}
		km, bearing := distanceBearing(self.Lat, self.Lon, *c.Lat, *c.Lon)
		if km > maxKM {
			out.Unplaced++
			continue
		}
		out.Nodes = append(out.Nodes, HeardNode{Key: key, Name: c.Name, Type: c.TypeName, Lat: *c.Lat, Lon: *c.Lon,
			KM: km, Bearing: bearing, Count: a.n, AvgSNR: a.sum / float64(a.snrN), BestSNR: a.best, LastAt: a.last})
	}
	sort.Slice(out.Nodes, func(i, j int) bool { return out.Nodes[i].KM > out.Nodes[j].KM })
	return out, nil
}

// --- links: the two directions of each link ----------------------------------

// LinkEnd names one end of a link.
type LinkEnd struct {
	ID   string `json:"id"` // full key, or "?<hash>"
	Name string `json:"name"`
}

// Direction summarises the SNR one end heard the other at.
type Direction struct {
	SNR     float64  `json:"snr"` // median
	Count   int      `json:"count"`
	LastAt  int64    `json:"last_at"` // ms
	Sources []string `json:"sources"` // trace | neighbor | advert
	snrs    []float64
}

// Link is a pair of nodes with a measurement in both directions.
type Link struct {
	A  LinkEnd   `json:"a"`
	B  LinkEnd   `json:"b"`
	AB Direction `json:"ab"` // B hearing A
	BA Direction `json:"ba"` // A hearing B
	// Delta is AB minus BA, in dB.
	Delta     float64 `json:"delta"`
	Uncertain bool    `json:"uncertain,omitempty"`
}

// Links is every two-way link, most lopsided first.
type Links struct {
	Links []Link `json:"links"`
	// OneWay counts pairs measured in one direction only.
	OneWay int `json:"one_way"`
}

// BuildLinks pairs the SNR measured each way, from traces, repeater neighbour
// tables and adverts heard directly.
func BuildLinks(ctx context.Context, st *store.Store, res *hops.Resolver, selfKey, selfName string, sinceMS int64) (*Links, error) {
	contacts, err := st.ListContacts(ctx, store.ContactFilter{})
	if err != nil {
		return nil, err
	}
	selfKey = strings.ToLower(selfKey)
	names := map[string]string{}
	for _, c := range contacts {
		names[c.PublicKey] = c.Name
	}
	if selfKey != "" {
		names[selfKey] = selfName
	}
	dirs := map[[2]string]*Direction{} // [from, to]
	uncertain := map[string]bool{}
	add := func(from, to, source string, ts int64, snr float64) {
		if from == "" || to == "" || from == to {
			return
		}
		k := [2]string{from, to}
		d := dirs[k]
		if d == nil {
			d = &Direction{}
			dirs[k] = d
		}
		d.snrs = append(d.snrs, snr)
		d.LastAt = max(d.LastAt, ts)
		if !contains(d.Sources, source) {
			d.Sources = append(d.Sources, source)
		}
	}
	id := func(h store.PathHop) string {
		v := h.Key
		if v == "" {
			v = "?" + h.Hash
		}
		if h.Key == "" || len(h.Candidates) > 0 {
			uncertain[v] = true
		}
		return v
	}

	trs, err := st.ListTraces(ctx, 1000, 0)
	if err != nil {
		return nil, err
	}
	for _, t := range trs {
		if !t.OK || t.TS < sinceMS || selfKey == "" {
			continue
		}
		// SNR i is node i+1 hearing node i; we are both ends of the chain.
		chain := []string{selfKey}
		for _, h := range res.Path(t.Path, "") {
			chain = append(chain, id(h))
		}
		chain = append(chain, selfKey)
		for i := 0; i+1 < len(chain) && i < len(t.SNRs); i++ {
			add(chain[i], chain[i+1], "trace", t.TS, t.SNRs[i])
		}
	}

	ns, err := st.LatestNeighbors(ctx, "")
	if err != nil {
		return nil, err
	}
	for _, n := range ns {
		if n.TS < sinceMS || n.SNR == nil {
			continue
		}
		from := n.Neighbor
		if selfKey != "" && strings.HasPrefix(selfKey, from) {
			from = selfKey
		} else if len(from) < hex.EncodedLen(32) {
			from = id(res.Neighbour(from, n.RepeaterKey))
		}
		add(from, n.RepeaterKey, "neighbor", n.TS, *n.SNR)
	}

	obs, err := st.AdvertObservations(ctx, sinceMS, "", 20000)
	if err != nil {
		return nil, err
	}
	for _, o := range obs {
		if o.PathLen == 0 && o.SNR != nil {
			add(o.PublicKey, selfKey, "advert", o.HeardAt, *o.SNR)
		}
	}

	end := func(v string) LinkEnd {
		if n := names[v]; n != "" {
			return LinkEnd{ID: v, Name: n}
		}
		if strings.HasPrefix(v, "?") {
			return LinkEnd{ID: v, Name: v[1:]}
		}
		return LinkEnd{ID: v, Name: v[:min(8, len(v))]}
	}
	finish := func(d *Direction) Direction {
		d.SNR, d.Count = median(d.snrs), len(d.snrs)
		return *d
	}
	out := &Links{Links: []Link{}}
	for k, d := range dirs {
		from, to := k[0], k[1]
		back, ok := dirs[[2]string{to, from}]
		if !ok {
			out.OneWay++
			continue
		}
		// Emit each pair once, with this radio (if present) as A.
		if to == selfKey || (from != selfKey && from > to) {
			continue
		}
		l := Link{A: end(from), B: end(to), AB: finish(d), BA: finish(back), Uncertain: uncertain[from] || uncertain[to]}
		l.Delta = l.AB.SNR - l.BA.SNR
		out.Links = append(out.Links, l)
	}
	sort.Slice(out.Links, func(i, j int) bool {
		a, b := math.Abs(out.Links[i].Delta), math.Abs(out.Links[j].Delta)
		if a != b {
			return a > b
		}
		return out.Links[i].A.ID+out.Links[i].B.ID < out.Links[j].A.ID+out.Links[j].B.ID
	})
	return out, nil
}

// --- collisions: repeaters that share a path hash ----------------------------

const maxHashWidth = 3

// SharedPrefix is a path hash that fits several repeaters.
type SharedPrefix struct {
	Prefix string            `json:"prefix"`
	Nodes  []store.Candidate `json:"nodes"`
	// Heard counts received path hops carrying this hash.
	Heard int `json:"heard"`
}

// HashWidth describes one path hash size.
type HashWidth struct {
	Bytes int `json:"bytes"`
	// Shared counts repeaters whose hash at this size is not theirs alone.
	Shared int            `json:"shared"`
	Groups []SharedPrefix `json:"groups"`
	// Hops counts received path hops sent at this size, Ambiguous those that
	// matched more than one known repeater, and Unknown those matching none.
	Hops      int `json:"hops"`
	Ambiguous int `json:"ambiguous"`
	Unknown   int `json:"unknown"`
}

// Collisions reports how often path hashes are ambiguous around this radio.
type Collisions struct {
	Repeaters int         `json:"repeaters"`
	Widths    []HashWidth `json:"widths"`
}

// BuildCollisions groups the repeaters heard since sinceMS by 1, 2 and 3 byte
// prefix, and counts the hops of received flood packets that were ambiguous.
func BuildCollisions(ctx context.Context, st *store.Store, sinceMS int64, maxHopKM float64) (*Collisions, error) {
	contacts, err := st.ListContacts(ctx, store.ContactFilter{})
	if err != nil {
		return nil, err
	}
	var relays []store.Contact
	for _, c := range contacts {
		if (c.Type == 2 || c.Type == 3) && c.LastSeen*1000 >= sinceMS {
			relays = append(relays, c)
		}
	}
	// Hops are matched against every known repeater: one not heard from lately
	// may still be relaying.
	res := hops.New(contacts, hops.Self{}, maxHopKM)

	heard := map[string]int{}
	err = st.Receptions(ctx, sinceMS, healthPacketLimit, func(r store.Reception) {
		if r.RouteType > 1 { // only flood routes list the relays travelled
			return
		}
		for _, h := range store.SplitPath(r.Path, r.PathLen) {
			heard[h]++
		}
	})
	if err != nil {
		return nil, err
	}

	out := &Collisions{Repeaters: len(relays)}
	for w := 1; w <= maxHashWidth; w++ {
		hw := HashWidth{Bytes: w, Groups: []SharedPrefix{}}
		groups := map[string][]store.Candidate{}
		for _, c := range relays {
			if len(c.PublicKey) >= 2*w {
				p := c.PublicKey[:2*w]
				groups[p] = append(groups[p], store.Candidate{Key: c.PublicKey, Name: c.Name})
			}
		}
		for p, nodes := range groups {
			if len(nodes) < 2 {
				continue
			}
			sort.Slice(nodes, func(i, j int) bool { return nodes[i].Name < nodes[j].Name })
			hw.Shared += len(nodes)
			hw.Groups = append(hw.Groups, SharedPrefix{Prefix: p, Nodes: nodes, Heard: heard[p]})
		}
		sort.Slice(hw.Groups, func(i, j int) bool {
			if hw.Groups[i].Heard != hw.Groups[j].Heard {
				return hw.Groups[i].Heard > hw.Groups[j].Heard
			}
			return hw.Groups[i].Prefix < hw.Groups[j].Prefix
		})
		for h, n := range heard {
			if len(h) != 2*w {
				continue
			}
			hw.Hops += n
			switch m := len(res.Matches(h)); {
			case m > 1:
				hw.Ambiguous += n
			case m == 0:
				hw.Unknown += n
			}
		}
		out.Widths = append(out.Widths, hw)
	}
	return out, nil
}
