// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package metrics

import (
	"context"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/vavallee/hoplight/internal/events"
	"github.com/vavallee/hoplight/internal/meshcore/protocol"
	"github.com/vavallee/hoplight/internal/radio"
	"github.com/vavallee/hoplight/internal/secretbox"
	"github.com/vavallee/hoplight/internal/store"
)

func TestRepeaterStatusAndTelemetryGauges(t *testing.T) {
	m := New()
	key := strings.Repeat("cd", 32)
	ctx := context.Background()
	m.observeReported(ctx, events.Event{Type: events.StatusResult, Data: map[string]any{"public_key": key, "status": &protocol.RepeaterStatus{BatteryMV: 3900, NoiseFloor: -110}}})
	m.observeReported(ctx, events.Event{Type: events.TelemetryResult, Data: map[string]any{"public_key": key, "values": []protocol.LPPValue{{Channel: 1, Name: "temperature", Unit: "°C", Value: 21.5}}}})
	rec := httptest.NewRecorder()
	m.Handler().ServeHTTP(rec, httptest.NewRequest("GET", "/metrics", nil))
	body := rec.Body.String()
	for _, want := range []string{
		`hoplight_repeater_battery_v{name="",node="cdcdcdcdcdcd"} 3.9`,
		`hoplight_repeater_noise_floor_dbm{name="",node="cdcdcdcdcdcd"} -110`,
		`hoplight_telemetry_value{channel="1",field="value",name="",node="cdcdcdcdcdcd",sensor="temperature",unit="°C"} 21.5`,
	} {
		if !strings.Contains(body, want) {
			t.Errorf("missing %s", want)
		}
	}
}

func scrape(t *testing.T, m *Metrics) string {
	t.Helper()
	rec := httptest.NewRecorder()
	m.Handler().ServeHTTP(rec, httptest.NewRequest("GET", "/metrics", nil))
	return rec.Body.String()
}

func wantLines(t *testing.T, body string, lines ...string) {
	t.Helper()
	for _, want := range lines {
		if !strings.Contains(body, want) {
			t.Errorf("missing %q", want)
		}
	}
}

func TestObservePacketsAndAdverts(t *testing.T) {
	m := New()
	snr, rssi := 6.5, -95
	m.observe(events.Event{Type: events.PacketRx, Data: radio.PacketEvent{Packet: &store.Packet{SNR: &snr, RSSI: &rssi, Decrypted: true}, Type: "ADVERT", Route: "flood"}})
	m.observe(events.Event{Type: events.PacketRx, Data: radio.PacketEvent{Packet: &store.Packet{}, Type: "TXT_MSG", Route: "direct"}})
	m.observe(events.Event{Type: events.PacketRx, Data: "not a packet event"})
	body := scrape(t, m)
	wantLines(t, body,
		`hoplight_packets_received_total{route="flood",type="ADVERT"} 1`,
		`hoplight_packets_received_total{route="direct",type="TXT_MSG"} 1`,
		`hoplight_packet_snr_db_count 1`,
		`hoplight_packet_rssi_dbm_count 1`,
		`hoplight_adverts_heard_total 1`,
	)
}

func TestUndecryptedAdvertsAreNotCountedAsValid(t *testing.T) {
	m := New()
	m.observe(events.Event{Type: events.PacketRx, Data: radio.PacketEvent{Packet: &store.Packet{Decrypted: false}, Type: "ADVERT", Route: "flood"}})
	wantLines(t, scrape(t, m), `hoplight_adverts_heard_total 0`)
}

func TestObserveRadioStateAndMessages(t *testing.T) {
	m := New()
	m.observe(events.Event{Type: events.RadioStatus, Data: radio.State{State: radio.StateConnected, Reconnects: 3}})
	wantLines(t, scrape(t, m), "hoplight_radio_connected 1", "hoplight_radio_reconnects 3")
	m.observe(events.Event{Type: events.RadioStatus, Data: radio.State{State: "connecting", Reconnects: 4}})
	wantLines(t, scrape(t, m), "hoplight_radio_connected 0", "hoplight_radio_reconnects 4")

	m.observe(events.Event{Type: events.MessageNew, Data: &store.Message{Kind: "channel", Direction: "in"}})
	m.observe(events.Event{Type: events.MessageUpdated, Data: &store.Message{Kind: "dm", Direction: "out", Status: "delivered"}})
	m.observe(events.Event{Type: events.MessageUpdated, Data: &store.Message{Kind: "dm", Direction: "out", Status: "sent"}})
	m.observe(events.Event{Type: events.MessageUpdated, Data: &store.Message{Kind: "channel", Direction: "out", Status: "failed"}})
	m.observe(events.Event{Type: events.AdvertHeard})
	body := scrape(t, m)
	wantLines(t, body,
		`hoplight_messages_total{direction="in",kind="channel"} 1`,
		`hoplight_dm_delivery_total{status="delivered"} 1`,
		`hoplight_nodes_discovered_total 1`,
	)
	if strings.Contains(body, `status="sent"`) || strings.Contains(body, `status="failed"`) {
		t.Error("only final outcomes of outgoing direct messages are counted")
	}
}

func TestObserveRadioStatsSkipsMissingFields(t *testing.T) {
	m := New()
	noise, battery, tx := -113, 4150, int64(42)
	m.observe(events.Event{Type: events.RadioStats, Data: store.RadioSample{NoiseFloor: &noise, BatteryMV: &battery, TxAirSecs: &tx}})
	wantLines(t, scrape(t, m), "hoplight_radio_noise_floor_dbm -113", "hoplight_radio_battery_volts 4.15", "hoplight_radio_tx_airtime_seconds 42", "hoplight_radio_last_snr_db 0")
}

func TestObserveTraces(t *testing.T) {
	m := New()
	m.observe(events.Event{Type: events.TraceResult, Data: &radio.TraceResult{OK: true}})
	m.observe(events.Event{Type: events.TraceResult, Data: &radio.TraceResult{OK: false}})
	m.observe(events.Event{Type: events.TraceResult, Data: &radio.TraceResult{OK: false}})
	wantLines(t, scrape(t, m), `hoplight_traces_total{outcome="ok"} 1`, `hoplight_traces_total{outcome="no_response"} 2`)
}

func TestRunConsumesBusEventsAndStopsWithItsContext(t *testing.T) {
	st := openStore(t)
	bus := events.New()
	m := New()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { m.Run(ctx, bus, st); close(done) }()

	deadline := time.Now().Add(2 * time.Second)
	for !strings.Contains(scrape(t, m), `hoplight_nodes_heard{type="repeater",window="1h"} 1`) && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	bus.Publish(events.AdvertHeard, nil)
	for !strings.Contains(scrape(t, m), "hoplight_nodes_discovered_total 1") && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
	}
	body := scrape(t, m)
	wantLines(t, body, "hoplight_nodes_discovered_total 1", `hoplight_nodes_heard{type="repeater",window="1h"} 1`, `hoplight_nodes_heard{type="chat",window="24h"} 0`, "hoplight_metrics_events_dropped_total 0")
	cancel()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("Run did not return after its context ended")
	}
}

func openStore(t *testing.T) *store.Store {
	t.Helper()
	box, err := secretbox.New(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(context.Background(), filepath.Join(t.TempDir(), "m.db"), box)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	key := strings.Repeat("c0", 32)
	if _, _, err := st.AdvertSeen(context.Background(), key, "Hilltop", 2, 100, nil, nil, nil, nil, 0); err != nil {
		t.Fatal(err)
	}
	return st
}
