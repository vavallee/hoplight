// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

// Package simseed fills an empty database with the simulator's generated
// history (status, neighbour tables, traces, adverts) so a development
// instance that runs only the simulator has weeks of data on first start.
// It never runs for a real radio: the caller passes a *sim.Radio.
package simseed

import (
	"context"
	"encoding/hex"
	"strings"
	"time"

	"github.com/vavallee/hoplight/internal/meshcore/packet"
	"github.com/vavallee/hoplight/internal/meshcore/sim"
	"github.com/vavallee/hoplight/internal/store"
)

// noReply is the error stored for a lost trace; it is the text the live
// service stores when a trace goes unanswered.
// AntennaMarkerLabel is the label of the marker stored at the antenna move.
const AntennaMarkerLabel = "Antenna moved 3 m higher"

const noReply = "no reply to the trace (a hop is out of range, busy or not forwarding)"

// Seed stores span of history ending at now, if the database holds no
// telemetry, neighbour tables or traces and has not been seeded before. It
// reports whether it stored anything.
func Seed(ctx context.Context, st *store.Store, r *sim.Radio, span time.Duration, now time.Time) (bool, error) {
	empty, err := st.HistoryEmpty(ctx)
	if err != nil || !empty {
		return false, err
	}
	h := r.History(now, span)
	if len(h.Status) == 0 {
		return false, nil // not a scenario world: nothing to store
	}
	b := store.HistoryBatch{}
	sf := r.SpreadingFactor()
	key := func(k [32]byte) string { return hex.EncodeToString(k[:]) }
	for _, p := range h.Status {
		b.Telemetry = append(b.Telemetry, store.HistoryTelemetry{Key: key(p.Key), Kind: "status", TS: p.At.UnixMilli(), Data: p.Status})
	}
	for _, p := range h.Telemetry {
		b.Telemetry = append(b.Telemetry, store.HistoryTelemetry{Key: key(p.Key), Kind: "lpp", TS: p.At.UnixMilli(), Data: p.Values})
	}
	for _, p := range h.Neighbours {
		snr, ago := p.SNR, p.HeardSecsAgo
		b.Neighbors = append(b.Neighbors, store.Neighbor{RepeaterKey: key(p.Key), Neighbor: key(p.Neighbour), SNR: &snr, HeardSecsAgo: &ago, TS: p.At.UnixMilli(), SF: &sf})
	}
	for _, p := range h.Traces {
		path := make([]string, len(p.Path))
		for i, c := range p.Path {
			path[i] = hex.EncodeToString([]byte{c})
		}
		dur := p.DurationMS
		t := store.TraceRecord{TS: p.At.UnixMilli(), HashSize: 1, Path: path, OK: p.OK, SNRs: p.SNRs, DurationMS: &dur, SF: &sf}
		if !p.OK {
			t.Error = noReply
		}
		b.Traces = append(b.Traces, t)
	}
	for _, p := range h.Adverts {
		hops := make([]string, len(p.Path))
		for i, c := range p.Path {
			hops[i] = hex.EncodeToString([]byte{c})
		}
		snr, rssi := p.SNR, p.RSSI
		a := store.HistoryAdvert{AdvertObservation: store.AdvertObservation{PublicKey: key(p.Key), HeardAt: p.At.UnixMilli(), AdvertTS: p.AdvertTS,
			RouteType: packet.RouteFlood, PathLen: p.PathHops, Path: strings.Join(hops, ","), HashSize: 1, SNR: &snr, RSSI: &rssi}}
		if p.HasLoc {
			lat, lon := p.Lat, p.Lon
			a.Lat, a.Lon = &lat, &lon
		}
		b.Adverts = append(b.Adverts, a)
	}
	for _, p := range h.Radio {
		nf, rssi, snr, tx, rx, batt := p.NoiseFloor, p.RSSI, p.SNR, p.TxAirSecs, p.RxAirSec, p.BatteryMV
		b.Radio = append(b.Radio, store.RadioSample{TS: p.At.UnixMilli(), NoiseFloor: &nf, LastRSSI: &rssi, LastSNR: &snr, TxAirSecs: &tx, RxAirSecs: &rx, BatteryMV: &batt})
	}
	current := map[string]store.HistoryPath{}
	for _, p := range h.Paths {
		hops := p.HeardHops
		hp := store.HistoryPath{Key: key(p.Key), PathLen: len(p.Path), Path: hex.EncodeToString(p.Path), FirstSeen: p.From.UnixMilli(), LastSeen: p.To.UnixMilli(), HeardHops: &hops, HeardCount: p.Heard}
		b.Paths = append(b.Paths, hp)
		current[hp.Key] = hp // the periods are oldest first
	}
	for _, c := range h.Contacts {
		hc := store.HistoryContact{Key: key(c.Key), Name: c.Name, Type: int(c.Type), LastAdvert: c.LastAdvert, LastSeen: c.LastSeen, Hops: c.Hops}
		// As when an advert is heard, a relayed advert's reading belongs to
		// the last repeater, not to the contact.
		if c.Hops == 0 {
			snr, rssi := c.SNR, c.RSSI
			hc.SNR, hc.RSSI = &snr, &rssi
		}
		if c.HasLoc {
			lat, lon := c.Lat, c.Lon
			hc.Lat, hc.Lon = &lat, &lon
		}
		if p, ok := current[hc.Key]; ok {
			hc.OutPathLen, hc.OutPath = p.PathLen, p.Path
		}
		b.Contacts = append(b.Contacts, hc)
	}
	if err := st.InsertHistory(ctx, b); err != nil {
		return false, err
	}
	// One marker where the scenario's antenna moves, so a before/after
	// comparison shows on a fresh instance.
	if info, ok := r.Scenario(); ok && !info.AntennaMoveAt.IsZero() && info.AntennaMoveAt.After(now.Add(-span)) && !info.AntennaMoveAt.After(now) {
		if _, err := st.CreateMarker(ctx, store.Marker{PublicKey: key(info.Direct.PublicKey), At: info.AntennaMoveAt, Kind: "antenna", Label: AntennaMarkerLabel,
			Note: "Seeded by the simulator: two neighbour links gain about 5 to 6 dB at this time."}); err != nil {
			return false, err
		}
	}
	return true, nil
}
