// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

// Package metrics exposes Prometheus metrics derived from the event bus, so
// mesh health can be graphed and alerted on outside HopLight.
package metrics

import (
	"context"
	"net/http"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/collectors"
	"github.com/prometheus/client_golang/prometheus/promhttp"

	"github.com/vavallee/hoplight/internal/events"
	"github.com/vavallee/hoplight/internal/radio"
	"github.com/vavallee/hoplight/internal/store"
	"github.com/vavallee/hoplight/internal/tsdb"
)

// Metrics owns the registry and collectors.
type Metrics struct {
	reg *prometheus.Registry

	connected    prometheus.Gauge
	reconnects   prometheus.Gauge
	packets      *prometheus.CounterVec
	packetSNR    prometheus.Histogram
	packetRSSI   prometheus.Histogram
	messages     *prometheus.CounterVec
	dmOutcome    *prometheus.CounterVec
	adverts      prometheus.Counter
	newNodes     prometheus.Counter
	noiseFloor   prometheus.Gauge
	lastSNR      prometheus.Gauge
	lastRSSI     prometheus.Gauge
	battery      prometheus.Gauge
	txAir        prometheus.Gauge
	rxAir        prometheus.Gauge
	traces       *prometheus.CounterVec
	busDropped   prometheus.CounterFunc
	contactsSeen *prometheus.GaugeVec

	// Reported by repeaters and sensors when asked: one gauge per status
	// field, labelled by node, and one telemetry gauge.
	repeater  map[string]*prometheus.GaugeVec
	telemetry *prometheus.GaugeVec
	name      tsdb.Namer
}

// New registers collectors. dropped reports events dropped by the metrics
// subscriber itself.
func New() *Metrics {
	reg := prometheus.NewRegistry()
	reg.MustRegister(collectors.NewGoCollector(), collectors.NewProcessCollector(collectors.ProcessCollectorOpts{}))
	m := &Metrics{reg: reg}
	f := promauto(reg)
	m.connected = f.gauge("hoplight_radio_connected", "1 when the companion radio session is up.")
	m.reconnects = f.gauge("hoplight_radio_reconnects", "Radio sessions that ended since start.")
	m.packets = f.counterVec("hoplight_packets_received_total", "Over-the-air packets heard, by payload type and route.", "type", "route")
	m.packetSNR = f.histogram("hoplight_packet_snr_db", "SNR of received packets.", prometheus.LinearBuckets(-20, 2.5, 17))
	m.packetRSSI = f.histogram("hoplight_packet_rssi_dbm", "RSSI of received packets.", prometheus.LinearBuckets(-130, 5, 17))
	m.messages = f.counterVec("hoplight_messages_total", "Messages stored, by kind and direction.", "kind", "direction")
	m.dmOutcome = f.counterVec("hoplight_dm_delivery_total", "Outgoing direct message final states.", "status")
	m.adverts = f.counter("hoplight_adverts_heard_total", "Valid adverts heard.")
	m.newNodes = f.counter("hoplight_nodes_discovered_total", "Nodes heard for the first time.")
	m.noiseFloor = f.gauge("hoplight_radio_noise_floor_dbm", "Companion radio noise floor.")
	m.lastSNR = f.gauge("hoplight_radio_last_snr_db", "SNR of the last packet the companion received.")
	m.lastRSSI = f.gauge("hoplight_radio_last_rssi_dbm", "RSSI of the last packet the companion received.")
	m.battery = f.gauge("hoplight_radio_battery_volts", "Companion battery voltage.")
	m.txAir = f.gauge("hoplight_radio_tx_airtime_seconds", "Cumulative companion transmit airtime.")
	m.rxAir = f.gauge("hoplight_radio_rx_airtime_seconds", "Cumulative companion receive airtime.")
	m.traces = f.counterVec("hoplight_traces_total", "Trace attempts by outcome.", "outcome")
	m.contactsSeen = f.gaugeVec("hoplight_nodes_heard", "Nodes heard within a window, by type.", "type", "window")
	m.repeater = map[string]*prometheus.GaugeVec{}
	m.telemetry = f.gaugeVec("hoplight_telemetry_value", "Latest Cayenne LPP value reported by a node.", "node", "name", "channel", "sensor", "unit", "field")
	m.name = func(context.Context, string) string { return "" }
	return m
}

type factory struct{ reg *prometheus.Registry }

func promauto(reg *prometheus.Registry) factory { return factory{reg} }

func (f factory) gauge(name, help string) prometheus.Gauge {
	g := prometheus.NewGauge(prometheus.GaugeOpts{Name: name, Help: help})
	f.reg.MustRegister(g)
	return g
}

func (f factory) gaugeVec(name, help string, labels ...string) *prometheus.GaugeVec {
	g := prometheus.NewGaugeVec(prometheus.GaugeOpts{Name: name, Help: help}, labels)
	f.reg.MustRegister(g)
	return g
}

func (f factory) counter(name, help string) prometheus.Counter {
	c := prometheus.NewCounter(prometheus.CounterOpts{Name: name, Help: help})
	f.reg.MustRegister(c)
	return c
}

func (f factory) counterVec(name, help string, labels ...string) *prometheus.CounterVec {
	c := prometheus.NewCounterVec(prometheus.CounterOpts{Name: name, Help: help}, labels)
	f.reg.MustRegister(c)
	return c
}

func (f factory) histogram(name, help string, buckets []float64) prometheus.Histogram {
	h := prometheus.NewHistogram(prometheus.HistogramOpts{Name: name, Help: help, Buckets: buckets})
	f.reg.MustRegister(h)
	return h
}

// Handler serves the registry.
func (m *Metrics) Handler() http.Handler {
	return promhttp.HandlerFor(m.reg, promhttp.HandlerOpts{Registry: m.reg})
}

// Run consumes bus events until ctx ends.
func (m *Metrics) Run(ctx context.Context, bus *events.Bus, st *store.Store) {
	sub := bus.Subscribe(1024, nil)
	defer sub.Close()
	m.busDropped = prometheus.NewCounterFunc(prometheus.CounterOpts{Name: "hoplight_metrics_events_dropped_total", Help: "Bus events the metrics consumer could not keep up with."},
		func() float64 { return float64(sub.Dropped.Load()) })
	_ = m.reg.Register(m.busDropped)
	m.name = tsdb.StoreNamer(st)
	go m.nodeGauges(ctx, st)
	for {
		select {
		case <-ctx.Done():
			return
		case e, ok := <-sub.C:
			if !ok {
				return
			}
			m.observe(e)
			m.observeReported(ctx, e)
		}
	}
}

func (m *Metrics) observe(e events.Event) {
	switch e.Type {
	case events.RadioStatus:
		if s, ok := e.Data.(radio.State); ok {
			m.reconnects.Set(float64(s.Reconnects))
			if s.State == radio.StateConnected {
				m.connected.Set(1)
			} else {
				m.connected.Set(0)
			}
		}
	case events.PacketRx:
		if p, ok := e.Data.(radio.PacketEvent); ok {
			m.packets.WithLabelValues(p.Type, p.Route).Inc()
			if p.SNR != nil {
				m.packetSNR.Observe(*p.SNR)
			}
			if p.RSSI != nil {
				m.packetRSSI.Observe(float64(*p.RSSI))
			}
		}
	case events.MessageNew:
		if msg, ok := e.Data.(*store.Message); ok {
			m.messages.WithLabelValues(msg.Kind, msg.Direction).Inc()
		}
	case events.MessageUpdated:
		if msg, ok := e.Data.(*store.Message); ok && msg.Kind == "dm" && msg.Direction == "out" && (msg.Status == "delivered" || msg.Status == "failed") {
			m.dmOutcome.WithLabelValues(msg.Status).Inc()
		}
	case events.AdvertHeard:
		m.newNodes.Inc()
	case events.ContactUpserted:
		// counted via packets; adverts below
	case events.RadioStats:
		if r, ok := e.Data.(store.RadioSample); ok {
			if r.NoiseFloor != nil {
				m.noiseFloor.Set(float64(*r.NoiseFloor))
			}
			if r.LastSNR != nil {
				m.lastSNR.Set(*r.LastSNR)
			}
			if r.LastRSSI != nil {
				m.lastRSSI.Set(float64(*r.LastRSSI))
			}
			if r.BatteryMV != nil {
				m.battery.Set(float64(*r.BatteryMV) / 1000)
			}
			if r.TxAirSecs != nil {
				m.txAir.Set(float64(*r.TxAirSecs))
			}
			if r.RxAirSecs != nil {
				m.rxAir.Set(float64(*r.RxAirSecs))
			}
		}
	case events.TraceResult:
		if t, ok := e.Data.(*radio.TraceResult); ok {
			if t.OK {
				m.traces.WithLabelValues("ok").Inc()
			} else {
				m.traces.WithLabelValues("no_response").Inc()
			}
		}
	}
	if e.Type == events.PacketRx {
		if p, ok := e.Data.(radio.PacketEvent); ok && p.Type == "ADVERT" && p.Decrypted {
			m.adverts.Inc()
		}
	}
}

// observeReported records what a repeater or sensor reported about itself.
func (m *Metrics) observeReported(ctx context.Context, e events.Event) {
	if e.Type != events.StatusResult && e.Type != events.TelemetryResult {
		return
	}
	for _, p := range tsdb.FromEvent(ctx, e, m.name) {
		switch p.Measurement {
		case tsdb.MRepeaterStatus:
			for field, v := range p.Fields {
				g, ok := m.repeater[field]
				if !ok {
					g = prometheus.NewGaugeVec(prometheus.GaugeOpts{Name: "hoplight_repeater_" + field, Help: "Latest " + field + " reported by a repeater or room server."}, []string{"node", "name"})
					if m.reg.Register(g) != nil {
						continue
					}
					m.repeater[field] = g
				}
				g.WithLabelValues(p.Tags["node"], p.Tags["name"]).Set(v)
			}
		case tsdb.MTelemetry:
			for field, v := range p.Fields {
				m.telemetry.WithLabelValues(p.Tags["node"], p.Tags["name"], p.Tags["channel"], p.Tags["sensor"], p.Tags["unit"], field).Set(v)
			}
		}
	}
}

// nodeGauges refreshes node-count gauges every minute from the store.
func (m *Metrics) nodeGauges(ctx context.Context, st *store.Store) {
	names := map[int]string{1: "chat", 2: "repeater", 3: "room", 4: "sensor"}
	refresh := func() {
		for _, w := range []struct {
			label string
			secs  int64
		}{{"1h", 3600}, {"24h", 86400}, {"7d", 7 * 86400}} {
			rows, err := st.DB.QueryContext(ctx, `SELECT type, COUNT(*) FROM contacts WHERE last_seen >= strftime('%s','now') - ? GROUP BY type`, w.secs)
			if err != nil {
				return
			}
			seen := map[string]bool{}
			for rows.Next() {
				var t, n int
				if rows.Scan(&t, &n) == nil && names[t] != "" {
					m.contactsSeen.WithLabelValues(names[t], w.label).Set(float64(n))
					seen[names[t]] = true
				}
			}
			rows.Close()
			for _, n := range names {
				if !seen[n] {
					m.contactsSeen.WithLabelValues(n, w.label).Set(0)
				}
			}
		}
	}
	refresh()
	t := time.NewTicker(time.Minute)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			refresh()
		}
	}
}
