// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

// Package hops turns the short key hashes in a packet path into the repeaters
// most likely meant. A one-byte hash often matches several, so the choice uses
// links seen elsewhere, then distance along the path, then recency.
package hops

import (
	"context"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/vavallee/hoplight/internal/store"
)

// Ways a hop's node was chosen.
const (
	ByUnique   = "unique"
	ByLink     = "link"
	ByDistance = "distance"
	ByRecent   = "recent"
	ByUnknown  = "unknown"
)

const (
	typeRepeater = 2
	typeRoom     = 3
)

// Self is this radio.
type Self struct {
	Key      string
	Lat, Lon float64
}

type point struct {
	lat, lon float64
	ok       bool
}

func at(lat, lon *float64) point {
	if lat == nil || lon == nil || (*lat == 0 && *lon == 0) {
		return point{}
	}
	return point{*lat, *lon, true}
}

func km(a, b point) float64 {
	const rad = math.Pi / 180
	x := (b.lon - a.lon) * rad * math.Cos((a.lat+b.lat)/2*rad)
	y := (b.lat - a.lat) * rad
	return 6371 * math.Hypot(x, y)
}

// Resolver resolves paths against a snapshot of the known mesh.
type Resolver struct {
	self   Self
	relays []store.Contact // most recently heard first
	byKey  map[string]store.Contact
	links  map[[2]string]int
	// maxHopKM is further than a single radio hop plausibly reaches.
	maxHopKM float64
}

// New builds a resolver with no link evidence. A candidate further than
// maxHopKM from the previous node is not taken as the relay on distance alone.
func New(contacts []store.Contact, self Self, maxHopKM float64) *Resolver {
	self.Key = strings.ToLower(self.Key)
	r := &Resolver{self: self, maxHopKM: maxHopKM, byKey: map[string]store.Contact{}, links: map[[2]string]int{}}
	for _, c := range contacts {
		r.byKey[c.PublicKey] = c
		if c.Type == typeRepeater || c.Type == typeRoom {
			r.relays = append(r.relays, c)
		}
	}
	sort.SliceStable(r.relays, func(i, j int) bool { return r.relays[i].LastSeen > r.relays[j].LastSeen })
	return r
}

// Matches returns the relays whose key starts with hash.
func (r *Resolver) Matches(hash string) []store.Contact {
	hash = strings.ToLower(hash)
	var out []store.Contact
	for _, c := range r.relays {
		if hash != "" && strings.HasPrefix(c.PublicKey, hash) {
			out = append(out, c)
		}
	}
	return out
}

func pair(a, b string) [2]string {
	if b < a {
		a, b = b, a
	}
	return [2]string{a, b}
}

// AddLink records that two nodes have been seen to hear each other.
func (r *Resolver) AddLink(a, b string) {
	if a != "" && b != "" && a != b {
		r.links[pair(a, b)]++
	}
}

func (r *Resolver) position(key string) point {
	if key == r.self.Key {
		return at(&r.self.Lat, &r.self.Lon)
	}
	c, ok := r.byKey[key]
	if !ok {
		return point{}
	}
	return at(c.Lat, c.Lon)
}

// pick chooses the relay for hash, given the nodes known to be adjacent to it
// and the nearest position along the path.
func (r *Resolver) pick(hash string, adjacent []string, near point) store.PathHop {
	hop := store.PathHop{Hash: strings.ToLower(hash), By: ByUnknown}
	m := r.Matches(hash)
	if len(m) == 0 {
		return hop
	}
	chosen, by := m[0], ByRecent
	if len(m) == 1 {
		by = ByUnique
	} else {
		for _, c := range m {
			hop.Candidates = append(hop.Candidates, store.Candidate{Key: c.PublicKey, Name: c.Name})
		}
		if c, ok := r.byLinks(m, adjacent); ok {
			chosen, by = c, ByLink
		} else if c, ok := r.byDistance(m, near); ok {
			chosen, by = c, ByDistance
		}
	}
	hop.Key, hop.Name, hop.By = chosen.PublicKey, chosen.Name, by
	return hop
}

// byLinks returns the candidate with strictly the most link evidence.
func (r *Resolver) byLinks(m []store.Contact, adjacent []string) (best store.Contact, ok bool) {
	top := 0
	for _, c := range m {
		n := 0
		for _, a := range adjacent {
			n += r.links[pair(c.PublicKey, a)]
		}
		switch {
		case n > top:
			best, top, ok = c, n, true
		case n == top:
			ok = false
		}
	}
	return best, ok
}

// byDistance returns a candidate that is clearly the plausible one: the only
// one in radio range, or less than half as far as the next. Every candidate
// needs a position, or the unplaced one could be the right one.
func (r *Resolver) byDistance(m []store.Contact, near point) (store.Contact, bool) {
	if !near.ok {
		return store.Contact{}, false
	}
	first, second := math.Inf(1), math.Inf(1)
	var best store.Contact
	for _, c := range m {
		p := at(c.Lat, c.Lon)
		if !p.ok {
			return store.Contact{}, false
		}
		switch d := km(near, p); {
		case d < first:
			best, first, second = c, d, first
		case d < second:
			second = d
		}
	}
	return best, first <= r.maxHopKM && (second > r.maxHopKM || first*2 < second)
}

// Path resolves a flood path, which runs from the sender (origin, if known) to
// this radio. It works backwards from this radio, whose position is certain.
func (r *Resolver) Path(hashes []string, origin string) []store.PathHop {
	origin = strings.ToLower(origin)
	out := make([]store.PathHop, len(hashes))
	next, near := r.self.Key, r.position(r.self.Key)
	for i := len(hashes) - 1; i >= 0; i-- {
		adjacent := []string{next}
		if i == 0 && origin != "" {
			adjacent = append(adjacent, origin)
		}
		out[i] = r.pick(hashes[i], adjacent, near)
		next = out[i].Key
		if p := r.position(next); p.ok {
			near = p
		}
	}
	return out
}

// Neighbour resolves an entry of a repeater's neighbour table.
func (r *Resolver) Neighbour(hash, repeaterKey string) store.PathHop {
	return r.pick(hash, []string{repeaterKey}, r.position(repeaterKey))
}

// sole returns the key a hash can only mean, or "".
func (r *Resolver) sole(hash string) string {
	if m := r.Matches(hash); len(m) == 1 {
		return m[0].PublicKey
	}
	return ""
}

func (r *Resolver) addChain(keys []string) {
	for i := 1; i < len(keys); i++ {
		r.AddLink(keys[i-1], keys[i])
	}
}

// Load builds a resolver from the store, taking link evidence only from
// observations whose hashes are unambiguous.
func Load(ctx context.Context, st *store.Store, self Self, maxHopKM float64) (*Resolver, error) {
	contacts, err := st.ListContacts(ctx, store.ContactFilter{})
	if err != nil {
		return nil, err
	}
	r := New(contacts, self, maxHopKM)

	ns, err := st.LatestNeighbors(ctx, "")
	if err != nil {
		return nil, err
	}
	for _, n := range ns {
		key := n.Neighbor
		if len(key) < 64 {
			key = r.sole(key)
		}
		r.AddLink(n.RepeaterKey, key)
	}

	traces, err := st.ListTraces(ctx, 1000, 0)
	if err != nil {
		return nil, err
	}
	for _, t := range traces {
		if !t.OK {
			continue
		}
		keys := []string{r.self.Key}
		for _, h := range t.Path {
			keys = append(keys, r.sole(h))
		}
		r.addChain(keys)
	}

	obs, err := st.AdvertObservations(ctx, time.Now().Add(-7*24*time.Hour).UnixMilli(), "", 20000)
	if err != nil {
		return nil, err
	}
	for _, o := range obs {
		keys := []string{o.PublicKey}
		for _, h := range store.SplitPath(o.Path, o.PathLen) {
			keys = append(keys, r.sole(h))
		}
		r.addChain(append(keys, r.self.Key))
	}
	return r, nil
}
