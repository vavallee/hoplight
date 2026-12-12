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
