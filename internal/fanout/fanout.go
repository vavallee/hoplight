// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

// Package fanout forwards mesh events to external systems: signed webhooks,
// Apprise notifications, MQTT and the MeshCore community packet feed. Each integration has its own bounded queue
// and worker, so a slow or failing sink never delays the radio or the others.
package fanout

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strconv"
	"sync"
	"time"

	"github.com/vavallee/hoplight/internal/events"
	"github.com/vavallee/hoplight/internal/radio"
	"github.com/vavallee/hoplight/internal/store"
	"github.com/vavallee/hoplight/internal/tsdb"
)

// Event selectors an integration can subscribe to.
const (
	SelDM          = "message.dm"      // incoming direct message
	SelChannel     = "message.channel" // incoming channel message
	SelNodeNew     = "node.new"        // node heard for the first time
	SelRadioStatus = "radio.status"    // connection state change
	SelPacket      = "packet.rx"       // every raw packet (high volume)
	SelDiag        = "diag.finished"   // diagnostic run finished
)

// Selectors lists every valid selector.
var Selectors = []string{SelDM, SelChannel, SelNodeNew, SelRadioStatus, SelPacket, SelDiag}

// Envelope is what sinks deliver.
type Envelope struct {
	Event string    `json:"event"`
	TS    time.Time `json:"ts"`
	// Text is a one-line human summary (used by notification sinks).
	Text string `json:"text"`
	Data any    `json:"data"`
	// channel id for channel messages, used for per-integration filters.
	channel string
}

// Common is the configuration shared by every integration type.
type Common struct {
	Events   []string `json:"events"`
	Channels []string `json:"channels,omitempty"` // channel ids; empty = all unmuted
}

func (c Common) wants(e *Envelope, muted bool) bool {
	match := false
	for _, s := range c.Events {
		if s == e.Event {
			match = true
		}
	}
	if !match {
		return false
	}
	if e.Event == SelChannel {
		if len(c.Channels) == 0 {
			return !muted
		}
		for _, ch := range c.Channels {
			if ch == e.channel {
				return true
			}
		}
		return false
	}
	return true
}

// sink delivers envelopes for one integration.
type sink interface {
	common() Common
	deliver(ctx context.Context, e *Envelope) error
	close()
}

// errDropped is returned for an event a sink discarded because it is not
// connected. The connection's own error stays on record.
var errDropped = errors.New("dropped while not connected")

// starter is a sink that keeps its own connection open between events.
type starter interface {
	start(report func(errMsg string))
}

type worker struct {
	id    int64
	name  string
	sink  sink
	queue chan *Envelope
	// pts carries metrics to a pointSink; nil for event sinks.
	pts  chan tsdb.Point
	stop context.CancelFunc
	done chan struct{}
}

// Manager owns integration workers.
type Manager struct {
	store  *store.Store
	bus    *events.Bus
	log    *slog.Logger
	policy Policy

	// Radio signs community feed logins, and Version names this build in
	// them. Set both before Run.
	Radio   Radio
	Version string
	// RepeaterPoll is HOPLIGHT_REPEATER_POLL; the reachability states the
	// exporters see depend on it.
	RepeaterPoll time.Duration

	mu      sync.Mutex
	workers map[int64]*worker
	wg      sync.WaitGroup

	lastState string
}

// New creates the manager.
func New(st *store.Store, bus *events.Bus, log *slog.Logger, policy Policy) *Manager {
	return &Manager{store: st, bus: bus, log: log, policy: policy, workers: map[int64]*worker{}}
}

// Policy returns the egress policy.
func (m *Manager) Policy() Policy { return m.policy }

// Run loads integrations and dispatches events until ctx ends.
func (m *Manager) Run(ctx context.Context) {
	if err := m.Reload(ctx); err != nil {
		m.log.Error("load integrations", "err", err)
	}
	go m.runPoints(ctx)
	sub := m.bus.Subscribe(1024, func(e events.Event) bool {
		switch e.Type {
		case events.MessageNew, events.AdvertHeard, events.RadioStatus, events.PacketRx, events.DiagRunUpdated:
			return e.Perm == ""
		}
		return false
	})
	defer sub.Close()
	for {
		select {
		case <-ctx.Done():
			m.stopAll()
			return
		case e, ok := <-sub.C:
			if !ok {
				return
			}
			env := m.envelope(ctx, e)
			if env == nil {
				continue
			}
			m.dispatch(ctx, env)
		}
	}
}

func (m *Manager) envelope(ctx context.Context, e events.Event) *Envelope {
	env := &Envelope{TS: e.TS, Data: e.Data}
	switch e.Type {
	case events.MessageNew:
		msg, ok := e.Data.(*store.Message)
		if !ok || msg.Direction != "in" || msg.TxtType == 1 {
			return nil
		}
		if msg.Kind == "dm" {
			if c, err := m.store.ContactByKey(ctx, msg.SenderKey); err == nil && c.Blocked {
				return nil
			}
			env.Event = SelDM
			env.Text = fmt.Sprintf("DM from %s: %s", nameOr(msg.SenderName, msg.SenderKey), msg.Text)
		} else {
			env.Event, env.channel = SelChannel, msg.Conversation
			chName := "#" + msg.Conversation
			if id, err := strconv.ParseInt(msg.Conversation, 10, 64); err == nil {
				if ch, err := m.store.ChannelByID(ctx, id); err == nil {
					chName = ch.Name
				}
			}
			env.Text = fmt.Sprintf("[%s] %s: %s", chName, msg.SenderName, msg.Text)
		}
	case events.AdvertHeard:
		env.Event = SelNodeNew
		if d, ok := e.Data.(map[string]any); ok {
			if c, ok := d["contact"].(*store.Contact); ok {
				env.Text = fmt.Sprintf("New %s heard: %s (%s)", c.TypeName, nameOr(c.Name, c.PublicKey[:12]), c.PublicKey[:12])
			}
		}
	case events.RadioStatus:
		st, ok := e.Data.(radio.State)
		if !ok || st.State == m.lastState {
			return nil
		}
		m.lastState = st.State
		env.Event = SelRadioStatus
		env.Text = "Radio " + st.State
		if st.Error != "" {
			env.Text += ": " + st.Error
		}
	case events.PacketRx:
		env.Event = SelPacket
	case events.DiagRunUpdated:
		d, ok := e.Data.(map[string]any)
		if !ok {
			return nil
		}
		status, _ := d["status"].(string)
		if status == "running" {
			return nil
		}
		env.Event = SelDiag
		env.Text = fmt.Sprintf("Diagnostic run #%v %s", d["id"], status)
	default:
		return nil
	}
	return env
}

func nameOr(name, fallback string) string {
	if name != "" {
		return name
	}
	if len(fallback) > 12 {
		return fallback[:12]
	}
	return fallback
}

func (m *Manager) dispatch(ctx context.Context, env *Envelope) {
	muted := false
	if env.Event == SelChannel {
		if id, err := strconv.ParseInt(env.channel, 10, 64); err == nil {
			if ch, err := m.store.ChannelByID(ctx, id); err == nil {
				muted = ch.Muted
			}
		}
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, w := range m.workers {
		if !w.sink.common().wants(env, muted) {
			continue
		}
		select {
		case w.queue <- env:
		default:
			m.log.Warn("integration queue full; dropping event", "integration", w.name, "event", env.Event)
		}
	}
}

// Reload rebuilds workers from the store.
func (m *Manager) Reload(ctx context.Context) error {
	ins, err := m.store.ListIntegrations(ctx)
	if err != nil {
		return err
	}
	m.stopAll()
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, in := range ins {
		if !in.Enabled {
			continue
		}
		s, err := m.build(in.Type, in.Config)
		if err != nil {
			msg := ScrubURLs(err.Error())
			m.log.Warn("integration disabled by invalid config", "integration", in.Name, "err", msg)
			_ = m.store.IntegrationResult(ctx, in.ID, msg)
			continue
		}
		wctx, cancel := context.WithCancel(context.Background())
		w := &worker{id: in.ID, name: in.Name, sink: s, queue: make(chan *Envelope, 256), stop: cancel, done: make(chan struct{})}
		m.workers[in.ID] = w
		m.wg.Add(1)
		if ps, ok := s.(pointSink); ok {
			w.pts = make(chan tsdb.Point, pointQueue)
			go m.workPoints(wctx, w, ps)
			continue
		}
		go m.work(wctx, w)
		if st, ok := s.(starter); ok {
			id, name := in.ID, in.Name
			st.start(func(msg string) {
				msg = ScrubURLs(msg)
				if err := m.store.IntegrationResult(context.Background(), id, msg); err != nil {
					m.log.Warn("record integration state", "integration", name, "err", err)
				}
			})
		}
	}
	return nil
}

func (m *Manager) stopAll() {
	m.mu.Lock()
	ws := m.workers
	m.workers = map[int64]*worker{}
	m.mu.Unlock()
	for _, w := range ws {
		w.stop()
		<-w.done
		w.sink.close()
	}
}

func (m *Manager) work(ctx context.Context, w *worker) {
	defer m.wg.Done()
	defer close(w.done)
	for {
		select {
		case <-ctx.Done():
			return
		case env := <-w.queue:
			err := deliver(ctx, w.sink, env)
			if ctx.Err() != nil {
				return
			}
			if errors.Is(err, errDropped) {
				continue
			}
			msg := ""
			if err != nil {
				msg = ScrubURLs(err.Error())
				m.log.Warn("integration delivery failed", "integration", w.name, "event", env.Event, "err", msg)
			}
			_ = m.store.IntegrationResult(context.Background(), w.id, msg)
		}
	}
}

// deliver turns a panic in a sink into a delivery error, so that a message
// from the mesh cannot end the process.
func deliver(ctx context.Context, s sink, env *Envelope) (err error) {
	defer func() {
		if v := recover(); v != nil {
			err = fmt.Errorf("panic: %v", v)
		}
	}()
	return s.deliver(ctx, env)
}

func (m *Manager) build(typ string, cfg json.RawMessage) (sink, error) {
	switch typ {
	case "webhook":
		return newWebhook(cfg, m.policy)
	case "apprise":
		return newApprise(cfg, m.policy)
	case "mqtt":
		return newMQTT(cfg, m.policy, m.log)
	case "community":
		return newCommunity(cfg, m.policy, m.Radio, m.Version, m.log)
	case "influxdb":
		return newInflux(cfg, m.policy)
	case "postgres":
		return newPostgres(cfg, m.policy)
	}
	return nil, fmt.Errorf("unknown integration type %q", typ)
}

// Validate checks a config for a type without starting it.
func (m *Manager) Validate(ctx context.Context, typ string, cfg json.RawMessage) error {
	if err := checkKeys(typ, cfg); err != nil {
		return err
	}
	s, err := m.build(typ, cfg)
	if err != nil {
		return err
	}
	defer s.close()
	_, metrics := s.(pointSink)
	for _, ev := range s.common().Events {
		if !validSelector(ev) {
			return fmt.Errorf("unknown event %q; valid: %v", ev, Selectors)
		}
	}
	if len(s.common().Events) == 0 && !metrics {
		return errors.New("select at least one event")
	}
	if h, ok := s.(interface{ host() string }); ok {
		pctx, cancel := context.WithTimeout(ctx, 5*time.Second)
		defer cancel()
		if err := m.policy.probe(pctx, h.host()); err != nil {
			return err
		}
	}
	return nil
}

func validSelector(s string) bool {
	for _, v := range Selectors {
		if v == s {
			return true
		}
	}
	return false
}

// Test delivers a synthetic event synchronously.
func (m *Manager) Test(ctx context.Context, typ string, cfg json.RawMessage) error {
	s, err := m.build(typ, cfg)
	if err != nil {
		return err
	}
	defer s.close()
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	if ps, ok := s.(pointSink); ok {
		return ps.test(ctx)
	}
	return s.deliver(ctx, &Envelope{Event: "test", TS: time.Now().UTC(), Text: "HopLight test notification", Data: map[string]string{"message": "If you can read this, the integration works."}})
}
