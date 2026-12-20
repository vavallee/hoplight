// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package diag

import (
	"context"
	"sort"
	"strings"
	"time"

	"github.com/vavallee/hoplight/internal/hops"
	"github.com/vavallee/hoplight/internal/meshcore/packet"
	"github.com/vavallee/hoplight/internal/store"
)

const (
	healthPacketLimit = 100000
	signalBuckets     = 48
)

// SignalBucket averages the readings in one slice of the window.
type SignalBucket struct {
	TS    int64   `json:"ts"` // ms, start of the slice
	SNR   float64 `json:"snr"`
	Count int     `json:"count"`
}

// DirectSignal summarises packets this radio received from a node itself.
type DirectSignal struct {
	Count    int            `json:"count"`
	LastAt   int64          `json:"last_at"`
	LastSNR  float64        `json:"last_snr"`
	LastRSSI *int           `json:"last_rssi"`
	AvgSNR   float64        `json:"avg_snr"`
	MinSNR   float64        `json:"min_snr"`
	MaxSNR   float64        `json:"max_snr"`
	Series   []SignalBucket `json:"series"`

	sum  float64
	sums [signalBuckets]float64
	ns   [signalBuckets]int
}

// NodeActivity is what this radio has seen one node do.
type NodeActivity struct {
	ID   string `json:"id"` // full key, or "?<hash>"
	Key  string `json:"key,omitempty"`
	Name string `json:"name"`
	// Ambiguous means some of this rests on a hash several repeaters share.
	Ambiguous bool `json:"ambiguous"`
	// Relayed counts distinct packets the node forwarded.
	Relayed     int   `json:"relayed"`
	Relayed1h   int   `json:"relayed_1h"`
	Relayed24h  int   `json:"relayed_24h"`
	LastRelayed int64 `json:"last_relayed"`
	// HopsAway counts relayed packets by how many hops the node is from here:
	// 1 means we heard its transmission ourselves.
	HopsAway map[int]int   `json:"hops_away"`
	Direct   *DirectSignal `json:"direct,omitempty"`
	// Reachability is set by the API for nodes that are known contacts.
	Reachability *ReachabilityBrief `json:"reachability,omitempty"`

	seen map[string]bool
}

// Repeaters reports relay activity and last-hop signal since sinceMS. Only
// flood packets name the relays they passed through.
func Repeaters(ctx context.Context, st *store.Store, res *hops.Resolver, sinceMS int64, now time.Time) ([]NodeActivity, error) {
	nodes := map[string]*NodeActivity{}
	contacts, err := st.ListContacts(ctx, store.ContactFilter{})
	if err != nil {
		return nil, err
	}
	names := map[string]string{}
	for _, c := range contacts {
		names[c.PublicKey] = c.Name
	}
	node := func(id, key, name string) *NodeActivity {
		n := nodes[id]
		if n == nil {
			n = &NodeActivity{ID: id, Key: key, Name: name, HopsAway: map[int]int{}, seen: map[string]bool{}}
			nodes[id] = n
		}
		return n
	}
	nowMS := now.UnixMilli()
	span := max(nowMS-sinceMS, 1)

	err = st.Receptions(ctx, sinceMS, healthPacketLimit, func(r store.Reception) {
		flood := r.RouteType == packet.RouteFlood || r.RouteType == packet.RouteTransportFlood
		origin := ""
		if r.PayloadType == packet.TypeAdvert && r.PathLen == 0 && r.Decrypted {
			if p, err := packet.Parse(r.Raw); err == nil {
				if a, err := packet.DecodeAdvert(p.Payload); err == nil && a.SigValid {
					origin = strings.ToLower(a.PublicKey)
				}
			}
		}
		var path []store.PathHop
		// A trace's path field holds signal readings, not relays.
		if flood && r.PayloadType != packet.TypeTrace {
			path = res.Path(store.SplitPath(r.Path, r.PathLen), "")
		}
		var sender *NodeActivity
		for i, h := range path {
			id := h.Key
			if id == "" {
				id = "?" + h.Hash
			}
			n := node(id, h.Key, h.Name)
			n.Ambiguous = n.Ambiguous || len(h.Candidates) > 1
			if i == len(path)-1 {
				sender = n
			}
			if n.seen[r.Hash] {
				continue
			}
			n.seen[r.Hash] = true
			n.Relayed++
			n.LastRelayed = r.ReceivedAt
			n.HopsAway[len(path)-i]++
			if r.ReceivedAt >= nowMS-3600_000 {
				n.Relayed1h++
			}
			if r.ReceivedAt >= nowMS-86400_000 {
				n.Relayed24h++
			}
		}
		if origin != "" {
			sender = node(origin, origin, names[origin])
		}
		if sender == nil || r.SNR == nil {
			return
		}
		d := sender.Direct
		if d == nil {
			d = &DirectSignal{MinSNR: *r.SNR, MaxSNR: *r.SNR}
			sender.Direct = d
		}
		d.Count++
		d.sum += *r.SNR
		d.LastAt, d.LastSNR, d.LastRSSI = r.ReceivedAt, *r.SNR, r.RSSI
		d.MinSNR, d.MaxSNR = min(d.MinSNR, *r.SNR), max(d.MaxSNR, *r.SNR)
		b := int(min(max((r.ReceivedAt-sinceMS)*signalBuckets/span, 0), signalBuckets-1))
		d.sums[b] += *r.SNR
		d.ns[b]++
	})
	if err != nil {
		return nil, err
	}

	out := make([]NodeActivity, 0, len(nodes))
	for _, n := range nodes {
		if d := n.Direct; d != nil {
			d.AvgSNR = d.sum / float64(d.Count)
			d.Series = []SignalBucket{}
			for i, c := range d.ns {
				if c > 0 {
					d.Series = append(d.Series, SignalBucket{TS: sinceMS + span*int64(i)/signalBuckets, SNR: d.sums[i] / float64(c), Count: c})
				}
			}
		}
		out = append(out, *n)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Relayed != out[j].Relayed {
			return out[i].Relayed > out[j].Relayed
		}
		return out[i].ID < out[j].ID
	})
	return out, nil
}

// Clock states.
const (
	ClockOK    = "ok"
	ClockDrift = "drift"
	ClockWrong = "wrong"
	ClockUnset = "unset"
)

// Clock compares a node's advert timestamps with when they were heard.
type Clock struct {
	PublicKey string `json:"public_key"`
	Name      string `json:"name"`
	Type      string `json:"type"`
	// SkewSecs is positive when the node's clock is ahead of the server's.
	SkewSecs int64  `json:"skew_secs"`
	Status   string `json:"status"`
	HeardAt  int64  `json:"heard_at"`  // ms, latest advert
	AdvertTS int64  `json:"advert_ts"` // s, the node's clock then
	Adverts  int    `json:"adverts"`
	// WentBack means an advert carried an earlier time than the one before:
	// the clock was reset or corrected.
	WentBack bool `json:"went_back"`
}

// unsetBefore: a clock showing an earlier time than this was never set.
var unsetBefore = time.Date(2024, 1, 1, 0, 0, 0, 0, time.UTC).Unix()

func clockStatus(advertTS, skew int64) string {
	switch skew = max(skew, -skew); {
	case advertTS < unsetBefore:
		return ClockUnset
	case skew < 120:
		return ClockOK
	case skew < 3600:
		return ClockDrift
	}
	return ClockWrong
}

// Clocks reports clock error per node, worst first. It assumes this server's
// clock is right.
func Clocks(ctx context.Context, st *store.Store, sinceMS int64) ([]Clock, error) {
	obs, err := st.AdvertObservations(ctx, sinceMS, "", 20000)
	if err != nil {
		return nil, err
	}
	contacts, err := st.ListContacts(ctx, store.ContactFilter{})
	if err != nil {
		return nil, err
	}
	byKey := map[string]store.Contact{}
	for _, c := range contacts {
		byKey[c.PublicKey] = c
	}
	found := foldClocks(obs, byKey)
	out := make([]Clock, 0, len(found))
	for _, c := range found {
		out = append(out, *c)
	}
	sort.Slice(out, func(i, j int) bool {
		a, b := max(out[i].SkewSecs, -out[i].SkewSecs), max(out[j].SkewSecs, -out[j].SkewSecs)
		if a != b {
			return a > b
		}
		return out[i].PublicKey < out[j].PublicKey
	})
	return out, nil
}

// foldClocks reduces advert observations to one Clock per node. It sorts obs.
func foldClocks(obs []store.AdvertObservation, byKey map[string]store.Contact) map[string]*Clock {
	sort.SliceStable(obs, func(i, j int) bool { return obs[i].HeardAt < obs[j].HeardAt })
	found := map[string]*Clock{}
	for _, o := range obs {
		// Paths imported from another application carry no advert time.
		if o.AdvertTS <= 0 {
			continue
		}
		c := found[o.PublicKey]
		if c == nil {
			c = &Clock{PublicKey: o.PublicKey, Name: byKey[o.PublicKey].Name, Type: byKey[o.PublicKey].TypeName}
			found[o.PublicKey] = c
		} else if o.AdvertTS == c.AdvertTS {
			continue // the same advert by another path; the first copy is closest to its send time
		}
		c.WentBack = c.WentBack || o.AdvertTS < c.AdvertTS
		c.Adverts++
		c.HeardAt, c.AdvertTS = o.HeardAt, o.AdvertTS
		c.SkewSecs = o.AdvertTS - o.HeardAt/1000
		c.Status = clockStatus(o.AdvertTS, c.SkewSecs)
	}
	return found
}
