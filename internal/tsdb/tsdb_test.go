// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package tsdb

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/vavallee/hoplight/internal/events"
	"github.com/vavallee/hoplight/internal/meshcore/protocol"
	"github.com/vavallee/hoplight/internal/radio"
	"github.com/vavallee/hoplight/internal/store"
)

func noName(context.Context, string) string { return "" }

func TestLineProtocolEscapesAndSorts(t *testing.T) {
	p := Point{
		Measurement: "packet",
		Tags:        map[string]string{"type": "TXT MSG", "relay": "", "route": "a,b=c"},
		Fields:      map[string]float64{"snr_db": -2.5, "count": 1},
		Time:        time.UnixMilli(1765360000123),
	}
	got := string(AppendLine(nil, "hoplight_", p))
	want := "hoplight_packet,route=a\\,b\\=c,type=TXT\\ MSG count=1,snr_db=-2.5 1765360000123\n"
	if got != want {
		t.Fatalf("got  %q\nwant %q", got, want)
	}
}

func TestLineSkipsPointWithoutFiniteField(t *testing.T) {
	nan := 0.0
	nan /= nan
	if got := AppendLine(nil, "", Point{Measurement: "x", Fields: map[string]float64{"v": nan}}); len(got) != 0 {
		t.Fatalf("got %q", got)
	}
}

func TestRadioSampleFields(t *testing.T) {
	data, _ := json.Marshal(map[string]any{
		"core":    protocol.CoreStats{BatteryMV: 4100, UptimeSecs: 60, QueueLen: 2},
		"radio":   protocol.RadioStats{NoiseFloor: -112, LastRSSI: -90, LastSNR: 5.5, TxAirSecs: 10, RxAirSecs: 20},
		"packets": protocol.PacketStats{Recv: 7, Sent: 3},
	})
	pts := FromEvent(context.Background(), events.Event{Type: events.RadioStats, TS: time.Now(), Data: store.RadioSample{Data: data}}, noName)
	if len(pts) != 1 || pts[0].Measurement != MRadio {
		t.Fatalf("points: %+v", pts)
	}
	f := pts[0].Fields
	if f["battery_v"] != 4.1 || f["noise_floor_dbm"] != -112 || f["packets_recv"] != 7 || f["queue_len"] != 2 {
		t.Fatalf("fields: %v", f)
	}
}

func TestPacketTagsRelay(t *testing.T) {
	snr := 3.0
	e := events.Event{Type: events.PacketRx, Data: radio.PacketEvent{Packet: &store.Packet{SNR: &snr, Raw: make([]byte, 40)}, Type: "ADVERT", Route: "flood", Hops: []string{"aa", "bb"}}}
	pts := FromEvent(context.Background(), e, noName)
	if len(pts) != 1 || pts[0].Tags["relay"] != "bb" || pts[0].Fields["hops"] != 2 || pts[0].Fields["bytes"] != 40 || pts[0].Fields["snr_db"] != 3 {
		t.Fatalf("points: %+v", pts)
	}
}

func TestStatusAndTelemetryNameTheNode(t *testing.T) {
	key := strings.Repeat("ab", 32)
	name := func(_ context.Context, k string) string {
		if k == key {
			return "Hilltop"
		}
		return ""
	}
	st := FromEvent(context.Background(), events.Event{Type: events.StatusResult, Data: map[string]any{"public_key": key, "status": &protocol.RepeaterStatus{BatteryMV: 3900, UptimeSecs: 100, TxAirSecs: 5}}}, name)
	if len(st) != 1 || st[0].Tags["node"] != key[:12] || st[0].Tags["name"] != "Hilltop" || st[0].Fields["battery_v"] != 3.9 || st[0].Fields["tx_air_pct"] != 5 {
		t.Fatalf("status: %+v", st)
	}
	vals := []protocol.LPPValue{
		{Channel: 1, Name: "voltage", Unit: "V", Value: 4.2},
		{Channel: 2, Name: "gps", Value: map[string]float64{"lat": 44.6, "lon": -63.5}},
	}
	tl := FromEvent(context.Background(), events.Event{Type: events.TelemetryResult, Data: map[string]any{"public_key": key, "values": vals}}, name)
	if len(tl) != 2 || tl[0].Fields["value"] != 4.2 || tl[1].Fields["lat"] != 44.6 || tl[1].Tags["sensor"] != "gps" {
		t.Fatalf("telemetry: %+v", tl)
	}
}

func TestTraceHops(t *testing.T) {
	tr := &radio.TraceResult{OK: true, Path: []string{"aa", "bb"}, SNRs: []float64{5, 4, 3}, DurationMS: 900}
	pts := FromEvent(context.Background(), events.Event{Type: events.TraceResult, Data: tr}, noName)
	if len(pts) != 4 || pts[0].Measurement != MTrace || pts[3].Tags["node"] != "self" || pts[2].Tags["node"] != "bb" {
		t.Fatalf("points: %+v", pts)
	}
	if pts[0].Tags["path"] != "aa>bb" || pts[0].Tags["target"] != "" || pts[1].Tags["from"] != "self" || pts[3].Tags["from"] != "bb" {
		t.Fatalf("tags: %+v", pts)
	}
}

func TestOutAndBackTraceNamesTargetAndSender(t *testing.T) {
	tr := &radio.TraceResult{OK: true, Path: []string{"6d", "ab", "6d"}, SNRs: []float64{12, 9, -3, 11}}
	pts := FromEvent(context.Background(), events.Event{Type: events.TraceResult, Data: tr}, noName)
	if len(pts) != 5 || pts[0].Tags["target"] != "ab" {
		t.Fatalf("points: %+v", pts)
	}
	// Hops 1 and 3 are both received by 6d; "from" separates them.
	if h := pts[1].Tags; h["node"] != "6d" || h["from"] != "self" {
		t.Fatalf("hop 1: %+v", h)
	}
	if h := pts[3].Tags; h["node"] != "6d" || h["from"] != "ab" || h["target"] != "ab" {
		t.Fatalf("hop 3: %+v", h)
	}
	if traceTarget([]string{"6d", "ab"}) != "" || traceTarget([]string{"6d", "ab", "cd"}) != "" || traceTarget([]string{"6d"}) != "6d" {
		t.Fatal("traceTarget")
	}
}

func TestNeighbourPointsStampedWhenHeard(t *testing.T) {
	snr, ago, stale, bogus := 5.25, int64(90), int64(31*24*3600), int64(-1)
	ts := time.Date(2026, 12, 19, 4, 30, 40, 0, time.UTC)
	d := map[string]any{"public_key": "6d8f68e34e6a4fff", "neighbours": []store.Neighbor{
		{Neighbor: "f119eb34aaaaaaaaaaaa", SNR: &snr, HeardSecsAgo: &ago},
		{Neighbor: "bb", SNR: &snr, HeardSecsAgo: &stale},
		{Neighbor: "cc", SNR: &snr, HeardSecsAgo: &bogus},
		{Neighbor: "dd", HeardSecsAgo: &ago},
	}}
	name := func(_ context.Context, k string) string {
		return map[string]string{"6d8f68e34e6a4fff": "BRUNEL", "f119eb34aaaaaaaaaaaa": "Beverbank"}[k]
	}
	pts := FromEvent(context.Background(), events.Event{Type: events.NeighboursResult, TS: ts, Data: d}, name)
	if len(pts) != 1 {
		t.Fatalf("points: %+v", pts)
	}
	p := pts[0]
	want := map[string]string{"node": "6d8f68e34e6a", "name": "BRUNEL", "neighbour": "f119eb34aaaa", "neighbour_name": "Beverbank"}
	for k, v := range want {
		if p.Tags[k] != v {
			t.Errorf("tag %s = %q, want %q", k, p.Tags[k], v)
		}
	}
	if p.Measurement != MNeighbour || p.Fields["snr_db"] != 5.25 || !p.Time.Equal(time.Date(2026, 12, 19, 4, 29, 0, 0, time.UTC)) {
		t.Fatalf("point: %+v", p)
	}
}

func TestOnlyFinalOutgoingDMsCount(t *testing.T) {
	for _, tc := range []struct {
		m    store.Message
		want int
	}{
		{store.Message{Kind: "dm", Direction: "out", Status: "delivered"}, 1},
		{store.Message{Kind: "dm", Direction: "out", Status: "pending"}, 0},
		{store.Message{Kind: "dm", Direction: "in", Status: "delivered"}, 0},
		{store.Message{Kind: "channel", Direction: "out", Status: "failed"}, 0},
	} {
		m := tc.m
		if got := len(FromEvent(context.Background(), events.Event{Type: events.MessageUpdated, Data: &m}, noName)); got != tc.want {
			t.Errorf("%+v: %d points, want %d", tc.m, got, tc.want)
		}
	}
}
