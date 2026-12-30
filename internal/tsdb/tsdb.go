// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

// Package tsdb turns HopLight's events into time-series points for export
// to InfluxDB or PostgreSQL. Each point has a measurement, string tags and
// numeric fields; every field is a float so that a field never changes type
// between writes, which InfluxDB refuses.
package tsdb

import (
	"context"
	"encoding/json"
	"math"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/vavallee/hoplight/internal/diag"
	"github.com/vavallee/hoplight/internal/events"
	"github.com/vavallee/hoplight/internal/lora"
	"github.com/vavallee/hoplight/internal/meshcore/protocol"
	"github.com/vavallee/hoplight/internal/radio"
	"github.com/vavallee/hoplight/internal/store"
)

// Measurements, without the "hoplight_" prefix InfluxDB adds.
const (
	MRadio          = "radio"              // companion radio stats sample
	MRadioState     = "radio_state"        // companion connection state
	MPacket         = "packet"             // every packet heard
	MMessage        = "message"            // every stored message
	MDMDelivery     = "dm_delivery"        // final state of an outgoing direct message
	MTrace          = "trace"              // trace outcome
	MTraceHop       = "trace_hop"          // per-hop SNR of a trace
	MRepeaterStatus = "repeater_status"    // status reported by a repeater or room server
	MTelemetry      = "telemetry"          // Cayenne LPP value reported by a node
	MNodesHeard     = "nodes_heard"        // nodes heard within a window, by type
	MNeighbour      = "repeater_neighbour" // a repeater's last reading of one neighbour
	MMarker         = "marker"             // an operator-recorded event on a node, for dashboard annotations
	MReachability   = "reachability"       // a repeater's reachability state changed
)

// Measurements lists every measurement, for configuration checks.
var Measurements = []string{MRadio, MRadioState, MPacket, MMessage, MDMDelivery, MTrace, MTraceHop, MRepeaterStatus, MTelemetry, MNodesHeard, MNeighbour, MMarker, MReachability}

// Point is one sample.
type Point struct {
	Measurement string
	Tags        map[string]string
	Fields      map[string]float64
	// Strings are text fields (InfluxDB string fields; PostgreSQL tags). A
	// given name must always be text, never also a number.
	Strings map[string]string
	Time    time.Time
}

// Namer resolves a node's public key to its name ("" when unknown).
type Namer func(ctx context.Context, key string) string

// StoreNamer looks names up in the contact table.
func StoreNamer(st *store.Store) Namer {
	return func(ctx context.Context, key string) string {
		if c, err := st.ContactByKey(ctx, key); err == nil {
			return c.Name
		}
		return ""
	}
}

func f64[T int | int64 | uint16 | uint32](v T) float64 { return float64(v) }

func boolF(b bool) float64 {
	if b {
		return 1
	}
	return 0
}

// nodeTags identifies a node by its 12-hex-digit key prefix and name.
func nodeTags(ctx context.Context, name Namer, key string) map[string]string {
	t := map[string]string{"node": short(key)}
	if n := name(ctx, key); n != "" {
		t["name"] = n
	}
	return t
}

// maxNeighbourAge drops neighbour readings older than 30 days; larger ages
// come from a repeater clock that was set forward after the reading.
const maxNeighbourAge = 30 * 24 * 3600

// traceTarget names the far node of an out-and-back trace (a path that reads
// the same both ways, such as R>X>R); other paths have no target.
func traceTarget(path []string) string {
	if len(path) == 0 || len(path)%2 == 0 {
		return ""
	}
	for i := range len(path) / 2 {
		//nolint:gosec // G602: i < len(path)/2, so both indices are in range
		if path[i] != path[len(path)-1-i] {
			return ""
		}
	}
	return path[len(path)/2]
}

// snrFields is the snr_db field, with margin_db (the SNR above the decode
// limit of the spreading factor in force when it was measured) when sf is
// known and in SF5-SF12.
func snrFields(snr float64, sf *int) map[string]float64 {
	f := map[string]float64{"snr_db": snr}
	if sf != nil && *sf >= 5 && *sf <= 12 {
		if m, ok := lora.MarginDB(snr, uint8(*sf)); ok {
			f["margin_db"] = m
		}
	}
	return f
}

// ReachabilityTracker remembers each node's last reachability state so that
// only changes are exported.
type ReachabilityTracker struct {
	last map[string]string
}

// Observe returns a reachability point when key's state differs from the one
// last observed, and nil otherwise. The first observation of a node counts as
// a change (no "from" tag), so a dashboard has a state to start from.
func (t *ReachabilityTracker) Observe(key, name string, b diag.ReachabilityBrief, at time.Time) *Point {
	if t.last == nil {
		t.last = map[string]string{}
	}
	prev, seen := t.last[key]
	if seen && prev == b.State {
		return nil
	}
	t.last[key] = b.State
	tags := map[string]string{"node": short(key), "name": name, "state": b.State}
	if seen {
		tags["from"] = prev
	}
	return &Point{Measurement: MReachability, Tags: tags, Time: at,
		Fields: map[string]float64{"changed": 1, "attempts_since_reply": float64(b.AttemptsSinceReply)}}
}

// Reachability gives one point per repeater or room server whose state changed
// since the last call. poll is HOPLIGHT_REPEATER_POLL.
func (t *ReachabilityTracker) Reachability(ctx context.Context, st *store.Store, poll time.Duration, now time.Time) ([]Point, error) {
	briefs, err := diag.ReachabilityBriefs(ctx, st, poll, now)
	if err != nil {
		return nil, err
	}
	var out []Point
	for _, typ := range []int{int(protocol.AdvTypeRepeater), int(protocol.AdvTypeRoom)} {
		cs, err := st.ListContacts(ctx, store.ContactFilter{Type: typ})
		if err != nil {
			return nil, err
		}
		for _, c := range cs {
			if b, ok := briefs[c.PublicKey]; ok {
				if p := t.Observe(c.PublicKey, c.Name, b, now); p != nil {
					out = append(out, *p)
				}
			}
		}
	}
	return out, nil
}

func short(key string) string {
	if len(key) > 12 {
		return key[:12]
	}
	return key
}

// FromEvent converts one bus event; events that carry no metric give nil.
func FromEvent(ctx context.Context, e events.Event, name Namer) []Point {
	ts := e.TS
	if ts.IsZero() {
		ts = time.Now().UTC()
	}
	one := func(m string, tags map[string]string, fields map[string]float64) []Point {
		return []Point{{Measurement: m, Tags: tags, Fields: fields, Time: ts}}
	}
	switch e.Type {
	case events.MarkerCreated, events.MarkerUpdated:
		m, ok := e.Data.(store.Marker)
		if !ok || m.PublicKey == "" {
			return nil
		}
		// Stamped with when the event happened, so Grafana draws the
		// annotation there; saving the same marker again overwrites it.
		return []Point{{Measurement: MMarker, Tags: map[string]string{"node": short(m.PublicKey), "kind": m.Kind},
			Fields: map[string]float64{"marker": 1}, Strings: map[string]string{"label": m.Label}, Time: m.At}}
	case events.RadioStats:
		r, ok := e.Data.(store.RadioSample)
		if !ok {
			return nil
		}
		return radioPoint(r, ts)
	case events.RadioStatus:
		s, ok := e.Data.(radio.State)
		if !ok {
			return nil
		}
		return one(MRadioState, map[string]string{"state": s.State}, map[string]float64{
			"connected": boolF(s.State == radio.StateConnected), "reconnects": float64(s.Reconnects),
		})
	case events.PacketRx:
		p, ok := e.Data.(radio.PacketEvent)
		if !ok || p.Packet == nil {
			return nil
		}
		relay := ""
		if len(p.Hops) > 0 {
			relay = p.Hops[len(p.Hops)-1]
		}
		fields := map[string]float64{"count": 1, "hops": float64(len(p.Hops)), "bytes": float64(len(p.Raw)), "duplicate": boolF(p.Duplicate), "decrypted": boolF(p.Decrypted)}
		if p.SNR != nil {
			fields["snr_db"] = *p.SNR
		}
		if p.RSSI != nil {
			fields["rssi_dbm"] = float64(*p.RSSI)
		}
		return one(MPacket, map[string]string{"type": p.Type, "route": p.Route, "relay": relay}, fields)
	case events.MessageNew:
		m, ok := e.Data.(*store.Message)
		if !ok {
			return nil
		}
		fields := map[string]float64{"count": 1, "heard": float64(m.HeardCount)}
		if m.SNR != nil {
			fields["snr_db"] = *m.SNR
		}
		if m.RSSI != nil {
			fields["rssi_dbm"] = float64(*m.RSSI)
		}
		if m.PathLen != nil && *m.PathLen >= 0 {
			fields["hops"] = float64(*m.PathLen)
		}
		return one(MMessage, map[string]string{"kind": m.Kind, "direction": m.Direction}, fields)
	case events.MessageUpdated:
		m, ok := e.Data.(*store.Message)
		if !ok || m.Kind != "dm" || m.Direction != "out" || (m.Status != "delivered" && m.Status != "failed") {
			return nil
		}
		return one(MDMDelivery, map[string]string{"status": m.Status}, map[string]float64{"count": 1, "attempts": float64(m.Attempt + 1)})
	case events.TraceResult:
		t, ok := e.Data.(*radio.TraceResult)
		if !ok {
			return nil
		}
		path := strings.Join(t.Path, ">")
		target := traceTarget(t.Path)
		route := t.Route
		if route == "" {
			route = store.RouteUnknown
		}
		tt := map[string]string{"ok": strconv.FormatBool(t.OK), "path": path, "route": route}
		if target != "" {
			tt["target"] = target
		}
		out := one(MTrace, tt, map[string]float64{"count": 1, "hops": float64(len(t.Path)), "duration_ms": float64(t.DurationMS)})
		// SNR i is the receiver hearing the sender: the companion ("self")
		// sends first and hears the last hop.
		at := func(i int) string {
			if i < 0 || i >= len(t.Path) {
				return "self"
			}
			return t.Path[i]
		}
		for i, snr := range t.SNRs {
			tags := map[string]string{"hop": strconv.Itoa(i + 1), "node": at(i), "from": at(i - 1), "path": path, "route": route}
			if target != "" {
				tags["target"] = target
			}
			out = append(out, Point{Measurement: MTraceHop, Tags: tags, Fields: snrFields(snr, t.SF), Time: ts})
		}
		return out
	case events.NeighboursResult:
		d, ok := e.Data.(map[string]any)
		if !ok {
			return nil
		}
		key, _ := d["public_key"].(string)
		ns, _ := d["neighbours"].([]store.Neighbor)
		if key == "" {
			return nil
		}
		var out []Point
		for _, n := range ns {
			if n.SNR == nil || n.HeardSecsAgo == nil || *n.HeardSecsAgo < 0 || *n.HeardSecsAgo > maxNeighbourAge {
				continue
			}
			tags := nodeTags(ctx, name, key)
			tags["neighbour"] = short(n.Neighbor)
			tags["route"] = store.RouteDirect // a neighbour is one radio hop away
			if nn := name(ctx, n.Neighbor); nn != "" {
				tags["neighbour_name"] = nn
			}
			// Stamped when the repeater heard the neighbour, to the minute,
			// so the same reading fetched again overwrites itself.
			heard := ts.Add(-time.Duration(*n.HeardSecsAgo) * time.Second).Truncate(time.Minute)
			out = append(out, Point{Measurement: MNeighbour, Tags: tags, Fields: snrFields(*n.SNR, n.SF), Time: heard})
		}
		return out
	case events.StatusResult:
		d, ok := e.Data.(map[string]any)
		if !ok {
			return nil
		}
		key, _ := d["public_key"].(string)
		s, ok := d["status"].(*protocol.RepeaterStatus)
		if !ok || key == "" {
			return nil
		}
		return one(MRepeaterStatus, nodeTags(ctx, name, key), statusFields(s))
	case events.TelemetryResult:
		d, ok := e.Data.(map[string]any)
		if !ok {
			return nil
		}
		key, _ := d["public_key"].(string)
		vals, _ := d["values"].([]protocol.LPPValue)
		if key == "" {
			return nil
		}
		var out []Point
		for _, v := range vals {
			tags := nodeTags(ctx, name, key)
			tags["channel"] = strconv.Itoa(v.Channel)
			tags["sensor"] = v.Name
			if v.Unit != "" {
				tags["unit"] = v.Unit
			}
			fields := lppFields(v.Value)
			if len(fields) == 0 {
				continue
			}
			out = append(out, Point{Measurement: MTelemetry, Tags: tags, Fields: fields, Time: ts})
		}
		return out
	}
	return nil
}

func statusFields(s *protocol.RepeaterStatus) map[string]float64 {
	f := map[string]float64{
		"battery_v": float64(s.BatteryMV) / 1000, "tx_queue": f64(s.TxQueueLen), "noise_floor_dbm": f64(s.NoiseFloor),
		"last_rssi_dbm": f64(s.LastRSSI), "last_snr_db": s.LastSNR, "packets_recv": f64(s.PacketsRecv), "packets_sent": f64(s.PacketsSent),
		"tx_air_s": f64(s.TxAirSecs), "uptime_s": f64(s.UptimeSecs), "sent_flood": f64(s.SentFlood), "sent_direct": f64(s.SentDirect),
		"recv_flood": f64(s.RecvFlood), "recv_direct": f64(s.RecvDirect), "err_events": f64(s.ErrEvents),
		"direct_dups": f64(s.DirectDups), "flood_dups": f64(s.FloodDups),
	}
	if s.UptimeSecs > 0 {
		f["tx_air_pct"] = 100 * float64(s.TxAirSecs) / float64(s.UptimeSecs)
	}
	if s.RxAirSecs != nil {
		f["rx_air_s"] = f64(*s.RxAirSecs)
	}
	if s.RecvErrors != nil {
		f["recv_errors"] = f64(*s.RecvErrors)
	}
	if s.Posted != nil {
		f["posted"] = f64(*s.Posted)
	}
	if s.PostPush != nil {
		f["post_push"] = f64(*s.PostPush)
	}
	return f
}

// lppFields turns an LPP value into fields: a number is "value", a GPS fix
// or an accelerometer reading is one field per component.
func lppFields(v any) map[string]float64 {
	switch x := v.(type) {
	case float64:
		return map[string]float64{"value": x}
	case int:
		return map[string]float64{"value": float64(x)}
	case bool:
		return map[string]float64{"value": boolF(x)}
	case map[string]any:
		out := map[string]float64{}
		for k, c := range x {
			if n, ok := c.(float64); ok {
				out[k] = n
			}
		}
		return out
	}
	// Other shapes (structs) are read through JSON.
	b, err := json.Marshal(v)
	if err != nil {
		return nil
	}
	var m map[string]any
	if json.Unmarshal(b, &m) == nil {
		return lppFields(m)
	}
	var n float64
	if json.Unmarshal(b, &n) == nil {
		return map[string]float64{"value": n}
	}
	return nil
}

func radioPoint(r store.RadioSample, ts time.Time) []Point {
	f := map[string]float64{}
	var d struct {
		Core    *protocol.CoreStats   `json:"core"`
		Radio   *protocol.RadioStats  `json:"radio"`
		Packets *protocol.PacketStats `json:"packets"`
	}
	_ = json.Unmarshal(r.Data, &d)
	if c := d.Core; c != nil {
		f["battery_v"], f["uptime_s"], f["queue_len"], f["err_flags"] = float64(c.BatteryMV)/1000, f64(c.UptimeSecs), f64(c.QueueLen), f64(c.ErrFlags)
	} else if r.BatteryMV != nil {
		f["battery_v"] = float64(*r.BatteryMV) / 1000
	}
	if x := d.Radio; x != nil {
		f["noise_floor_dbm"], f["last_rssi_dbm"], f["last_snr_db"] = f64(x.NoiseFloor), f64(x.LastRSSI), x.LastSNR
		f["tx_air_s"], f["rx_air_s"] = f64(x.TxAirSecs), f64(x.RxAirSecs)
	} else {
		if r.NoiseFloor != nil {
			f["noise_floor_dbm"] = float64(*r.NoiseFloor)
		}
		if r.LastRSSI != nil {
			f["last_rssi_dbm"] = float64(*r.LastRSSI)
		}
		if r.LastSNR != nil {
			f["last_snr_db"] = *r.LastSNR
		}
	}
	if p := d.Packets; p != nil {
		f["packets_recv"], f["packets_sent"], f["recv_errors"] = f64(p.Recv), f64(p.Sent), f64(p.RecvErrors)
		f["sent_flood"], f["sent_direct"], f["recv_flood"], f["recv_direct"] = f64(p.SentFlood), f64(p.SentDirect), f64(p.RecvFlood), f64(p.RecvDirect)
	}
	if len(f) == 0 {
		return nil
	}
	return []Point{{Measurement: MRadio, Tags: map[string]string{}, Fields: f, Time: ts}}
}

// NodesHeard gives one point per node type and window, from the store.
func NodesHeard(ctx context.Context, st *store.Store, now time.Time) ([]Point, error) {
	names := map[int]string{1: "chat", 2: "repeater", 3: "room", 4: "sensor"}
	var out []Point
	for _, w := range []struct {
		label string
		secs  int64
	}{{"1h", 3600}, {"24h", 86400}, {"7d", 7 * 86400}} {
		counts, err := st.CountContactsSeen(ctx, now.Unix()-w.secs)
		if err != nil {
			return nil, err
		}
		for t, n := range names {
			out = append(out, Point{Measurement: MNodesHeard, Tags: map[string]string{"type": n, "window": w.label}, Fields: map[string]float64{"count": float64(counts[t])}, Time: now})
		}
	}
	return out, nil
}

// --- InfluxDB line protocol ------------------------------------------------

var (
	escMeasurement = strings.NewReplacer(",", `\,`, " ", `\ `, "\n", `\n`)
	escString      = strings.NewReplacer(`\`, `\\`, `"`, `\"`, "\n", " ", "\r", " ")
	escKey         = strings.NewReplacer(",", `\,`, "=", `\=`, " ", `\ `, "\n", `\n`)
)

// AppendLine appends p in InfluxDB line protocol with millisecond
// timestamps. Empty tag values are left out, as the protocol requires; a
// point without a finite field is skipped.
func AppendLine(b []byte, prefix string, p Point) []byte {
	keys := make([]string, 0, len(p.Fields))
	for k, v := range p.Fields {
		if !math.IsNaN(v) && !math.IsInf(v, 0) {
			keys = append(keys, k)
		}
	}
	skeys := make([]string, 0, len(p.Strings))
	for k := range p.Strings {
		skeys = append(skeys, k)
	}
	if len(keys)+len(skeys) == 0 {
		return b
	}
	sort.Strings(keys)
	sort.Strings(skeys)
	b = append(b, escMeasurement.Replace(prefix+p.Measurement)...)
	tags := make([]string, 0, len(p.Tags))
	for k, v := range p.Tags {
		if v != "" {
			tags = append(tags, k)
		}
	}
	sort.Strings(tags) // InfluxDB stores sorted tags; sending them sorted is faster
	for _, k := range tags {
		b = append(b, ',')
		b = append(b, escKey.Replace(k)...)
		b = append(b, '=')
		b = append(b, escKey.Replace(p.Tags[k])...)
	}
	for i, k := range keys {
		if i == 0 {
			b = append(b, ' ')
		} else {
			b = append(b, ',')
		}
		b = append(b, escKey.Replace(k)...)
		b = append(b, '=')
		b = strconv.AppendFloat(b, p.Fields[k], 'g', -1, 64)
	}
	for i, k := range skeys {
		if i == 0 && len(keys) == 0 {
			b = append(b, ' ')
		} else {
			b = append(b, ',')
		}
		b = append(b, escKey.Replace(k)...)
		b = append(b, '=')
		b = append(b, '"')
		b = append(b, escString.Replace(p.Strings[k])...)
		b = append(b, '"')
	}
	b = append(b, ' ')
	b = strconv.AppendInt(b, p.Time.UnixMilli(), 10)
	return append(b, '\n')
}
