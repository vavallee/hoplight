// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package sim

import (
	"math"
	"time"

	"github.com/vavallee/hoplight/internal/meshcore/protocol"
)

// History is generated past activity of a scenario world: what an operator
// who had been polling the watched repeaters for a while would have stored.
// It comes from the same time model as the live replies, so the last samples
// continue into what the simulator answers now.
type History struct {
	Status     []StatusPoint
	Telemetry  []TelemetryPoint
	Neighbours []NeighbourPoint
	Traces     []TracePoint
	Adverts    []AdvertPoint
	Radio      []RadioPoint
	Contacts   []ContactSignal
	Paths      []PathPoint
}

// StatusPoint is a repeater status reply.
type StatusPoint struct {
	Key    [32]byte
	At     time.Time
	Status protocol.RepeaterStatus
}

// TelemetryPoint is a repeater telemetry reply.
type TelemetryPoint struct {
	Key    [32]byte
	At     time.Time
	Values []protocol.LPPValue
}

// NeighbourPoint is one row of a repeater's neighbour table at a time.
type NeighbourPoint struct {
	Key          [32]byte // the repeater reporting
	At           time.Time
	Neighbour    [32]byte
	SNR          float64
	HeardSecsAgo int64
}

// TracePoint is one trace attempt: Path holds 1-byte hop hashes; SNRs has one
// entry per hop plus the SNR the companion measured on the last, when OK.
type TracePoint struct {
	At         time.Time
	Path       []byte
	OK         bool
	SNRs       []float64
	DurationMS int64
}

// AdvertPoint is an advert heard by the companion.
type AdvertPoint struct {
	Key       [32]byte
	At        time.Time
	AdvertTS  int64
	Path      []byte
	SNR       float64
	RSSI      int
	Name      string
	Type      byte
	Lat, Lon  float64
	HasLoc    bool
	PathHops  int
	FromRadio bool
}

// RadioPoint is a sample of the companion's own radio.
type RadioPoint struct {
	At                  time.Time
	NoiseFloor, RSSI    int
	SNR                 float64
	TxAirSecs, RxAirSec int64
	BatteryMV           int
}

// PathPoint is a stretch of time during which the companion's stored route to
// a node stayed the same. Path holds the 1-byte hop hashes, first relay out of
// the companion first. Heard counts adverts heard from the node in the stretch,
// HeardHops is the hop count they arrived with.
type PathPoint struct {
	Key       [32]byte
	From, To  time.Time
	Path      []byte
	Heard     int
	HeardHops int
}

// ContactSignal is what the last advert from a stored contact said.
type ContactSignal struct {
	Key        [32]byte
	Name       string
	Type       byte
	LastAdvert int64
	LastSeen   int64
	Lat, Lon   float64
	HasLoc     bool
	SNR        float64
	RSSI       int
	Hops       int
}

func (r *Radio) rxAt(n *node, t time.Time) float64 {
	last := n.idx
	if len(n.path) > 0 {
		last = n.path[0]
	}
	if v, ok := r.w.linkAt(last, 0, t); ok {
		return v
	}
	return -5
}

// History generates span of activity ending at now. It is deterministic for
// the seed and now, and empty without Options.Scenarios.
func (r *Radio) History(now time.Time, span time.Duration) *History {
	r.mu.Lock()
	defer r.mu.Unlock()
	h := &History{}
	sc := r.w.scen
	if sc == nil {
		return h
	}
	seed := r.opts.Seed
	start := now.Add(-span)
	step := 15 * time.Minute
	first := start.Truncate(step).Add(step)
	nd := func(i int) *node { return r.w.nodes[i] }
	watched := append([]int{sc.idx.direct, sc.idx.remote}, sc.idx.relays...)

	for t := first; !t.After(now); t = t.Add(step) {
		for _, i := range watched {
			n := nd(i)
			st := r.statusAt(n, t)
			h.Status = append(h.Status, StatusPoint{Key: n.id.pub, At: t, Status: st})
			if t.Unix()/900%4 == 0 {
				hh := localHour(n, t)
				temp := n.tempC + 6*math.Sin(2*math.Pi*(hh-10)/24) + 0.3*hnorm(seed, uint64(i), uint64(t.Unix()/900), 31) //nolint:gosec
				h.Telemetry = append(h.Telemetry, TelemetryPoint{Key: n.id.pub, At: t, Values: []protocol.LPPValue{
					{Channel: 1, Type: 116, Name: "voltage", Unit: "V", Value: math.Round(float64(st.BatteryMV)/10) / 100},
					{Channel: 1, Type: 103, Name: "temperature", Unit: "°C", Value: math.Round(temp*10) / 10},
				}})
			}
		}
		self := nd(0)
		st := r.statusAt(self, t)
		h.Radio = append(h.Radio, RadioPoint{At: t, NoiseFloor: st.NoiseFloor, RSSI: st.LastRSSI, SNR: st.LastSNR,
			TxAirSecs: int64(st.TxAirSecs), RxAirSec: int64(*st.RxAirSecs), BatteryMV: st.BatteryMV})
	}

	// Neighbour tables, hourly, from the direct and remote repeaters.
	for t := first.Truncate(time.Hour).Add(time.Hour); !t.After(now); t = t.Add(time.Hour) {
		for _, i := range []int{sc.idx.direct, sc.idx.remote} {
			n := nd(i)
			at := t.Add(time.Duration(h01(seed, uint64(i), uint64(t.Unix()), 32)*600) * time.Second) //nolint:gosec
			if at.After(now) {
				continue
			}
			for _, l := range n.links {
				o := nd(l)
				if o.typ != protocol.AdvTypeRepeater {
					continue
				}
				h.Neighbours = append(h.Neighbours, NeighbourPoint{Key: n.id.pub, At: at, Neighbour: o.id.pub,
					SNR: r.neighbourSNR(n, l, at), HeardSecsAgo: int64(r.neighbourAgo(n, l, at))})
			}
		}
	}

	// Traces: every neighbour of the direct repeater in turn, the direct
	// repeater alone, and the remote repeater out and back through both
	// relays, alone and through each of its neighbours.
	hash := func(i int) byte { return nd(i).id.pub[0] }
	d, rm := sc.idx.direct, sc.idx.remote
	l1, l2 := sc.idx.relays[0], sc.idx.relays[1]
	trace := func(t time.Time, k int, idx []int) {
		path := make([]byte, len(idx))
		for j, i := range idx {
			path[j] = hash(i)
		}
		ctr := 0
		jit := func(s float64) float64 { ctr++; return quarter(s + 0.5*hnorm(seed, uint64(k), uint64(ctr), 33)) } //nolint:gosec
		lose := func(s float64) bool { ctr++; return !traceOK(s, h01(seed, uint64(k), uint64(ctr), 34)) }         //nolint:gosec
		snrs, final, ok := r.walkTrace(path, 1, t, jit, lose)
		tp := TracePoint{At: t, Path: path, OK: ok, DurationMS: int64(500+450*len(path)) + int64(h01(seed, uint64(k), 35)*900)} //nolint:gosec
		if ok {
			for _, b := range snrs {
				tp.SNRs = append(tp.SNRs, float64(int8(b))/4) //nolint:gosec
			}
			tp.SNRs = append(tp.SNRs, jit(final))
		} else {
			tp.DurationMS += 6000
		}
		h.Traces = append(h.Traces, tp)
	}
	for t := first.Truncate(30 * time.Minute).Add(30 * time.Minute); !t.After(now); t = t.Add(30 * time.Minute) {
		k := int(t.Unix() / 1800)
		j := sc.idx.dn[k%len(sc.idx.dn)]
		trace(t, k, []int{d, j, d})
		if k%4 == 0 {
			trace(t.Add(time.Minute), k+1_000_000, []int{d})
		}
		if k%6 == 0 {
			trace(t.Add(2*time.Minute), k+2_000_000, []int{l1, l2, rm, l2, l1})
		}
		if k%6 == 3 {
			m := sc.idx.rn[(k/6)%len(sc.idx.rn)]
			trace(t.Add(2*time.Minute), k+3_000_000, []int{l1, l2, rm, m, rm, l2, l1})
		}
	}

	// Adverts: scenario nodes every few hours, the rest less often; the silent
	// repeater only until it went quiet, long before the window ends.
	for _, n := range r.w.nodes[1:] {
		if !n.reachable || r.findContact(n.id.pub[:]) == nil {
			continue
		}
		every := 7 * time.Hour
		if n.scen {
			every = 3 * time.Hour
		}
		end, from := now, start
		if n.silent {
			end, from = time.Unix(int64(n.advertAt), 0), start.Add(-10*24*time.Hour)
		}
		var last *AdvertPoint
		for t := from.Truncate(every).Add(every); !t.After(end); t = t.Add(every) {
			at := t.Add(time.Duration(h01(seed, uint64(n.idx), uint64(t.Unix()), 36)*float64(every/2/time.Second)) * time.Second) //nolint:gosec
			if at.After(end) {
				break
			}
			snr := quarter(r.rxAt(n, at) + 0.5*hnorm(seed, uint64(n.idx), uint64(at.Unix()), 37)) //nolint:gosec
			rssi := int(math.Round(r.noiseAt(r.w.nodes[0], at) + snr))
			ap := AdvertPoint{Key: n.id.pub, At: at, AdvertTS: at.Unix() + n.skew, Path: r.w.pathHashes(reversed(n.path)), SNR: snr, RSSI: rssi,
				Name: n.name, Type: n.typ, Lat: n.lat, Lon: n.lon, HasLoc: n.shareLoc, PathHops: n.hops}
			h.Adverts = append(h.Adverts, ap)
			last = &ap
		}
		if last != nil {
			h.Contacts = append(h.Contacts, ContactSignal{Key: n.id.pub, Name: n.name, Type: n.typ, LastAdvert: last.AdvertTS,
				LastSeen: last.At.Unix(), Lat: n.lat, Lon: n.lon, HasLoc: n.shareLoc, SNR: last.SNR, RSSI: last.RSSI, Hops: n.hops})
		}
	}
	r.routeHistory(h, now, span)
	return h
}

// routeHistory adds the one route change in the window: the remote repeater
// was reached through Low Pass RPT and Dune Top RPT until a few days ago, and
// since through Low Pass RPT and Tall Pine RPT, the route the radio stores.
// The earlier route is a stale one, so it does not have to be a chain the
// simulated radio links could carry.
func (r *Radio) routeHistory(h *History, now time.Time, span time.Duration) {
	sc := r.w.scen
	rm := r.w.nodes[sc.idx.remote]
	cur := r.w.pathHashes(rm.path)
	old := r.w.pathHashes([]int{sc.idx.relays[0], sc.idx.rn[0]})
	changeAt := now.Add(-min(5*24*time.Hour, span/2)).Truncate(time.Hour).Add(9 * time.Hour)
	heard := func(from, to time.Time) (n int) {
		for _, a := range h.Adverts {
			if a.Key == rm.id.pub && !a.At.Before(from) && a.At.Before(to) {
				n++
			}
		}
		return n
	}
	start := now.Add(-span)
	h.Paths = append(h.Paths,
		PathPoint{Key: rm.id.pub, From: start, To: changeAt, Path: old, Heard: heard(start, changeAt), HeardHops: len(old)},
		PathPoint{Key: rm.id.pub, From: changeAt, To: now, Path: cur, Heard: heard(changeAt, now.Add(time.Second)), HeardHops: len(cur)})
}

// SpreadingFactor is the radio's LoRa spreading factor, the one the generated
// history was "recorded" at.
func (r *Radio) SpreadingFactor() int {
	r.mu.Lock()
	defer r.mu.Unlock()
	return int(r.prefs.sf)
}
