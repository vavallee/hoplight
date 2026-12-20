// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

// Package events is an in-process publish/subscribe bus. The radio service
// publishes; the WebSocket hub, integrations and metrics subscribe.
package events

import (
	"sync"
	"sync/atomic"
	"time"
)

// Event types published on the bus. They double as WebSocket event names.
const (
	RadioStatus      = "radio.status"     // connection state changed
	RadioInfo        = "radio.info"       // self info / device info refreshed
	RadioStats       = "radio.stats"      // periodic stats sample
	ContactUpserted  = "contact.upserted" // contact added/changed
	ContactDeleted   = "contact.deleted"
	ChannelUpserted  = "channel.upserted"
	ChannelDeleted   = "channel.deleted"
	MessageNew       = "message.new"
	MessageUpdated   = "message.updated" // delivery status changed
	PacketRx         = "packet.rx"
	AdvertHeard      = "advert.heard"
	TraceResult      = "trace.result"
	PathDiscovered   = "path.discovered"
	TelemetryResult  = "telemetry.result"
	StatusResult     = "status.result"
	RepeaterCLIReply = "repeater.cli"
	DiagRunUpdated   = "diag.run"
	DiscoverResponse = "discover.response"
	NeighboursResult = "neighbours.result" // a repeater's neighbour table was fetched
	NodeRequest      = "node.request"      // a request to a node was sent, answered or not (data: public_key, kind, answered, at in ms)
	MarkerCreated    = "marker.created"    // an operator marked an event on a node (data: store.Marker)
	MarkerUpdated    = "marker.updated"
	MarkerDeleted    = "marker.deleted"
	LogLine          = "log"
)

// Event is one bus message.
type Event struct {
	Seq  uint64    `json:"seq"`
	Type string    `json:"type"`
	TS   time.Time `json:"ts"`
	Data any       `json:"data"`
	// Perm, when set, restricts delivery to subscribers holding it
	// (e.g. repeater CLI replies to repeater:admin).
	Perm string `json:"-"`
}

// Bus fans events out to subscribers.
type Bus struct {
	mu   sync.RWMutex
	subs map[*Subscription]struct{}
	seq  atomic.Uint64
}

// Subscription receives events on C. Events are dropped (and Dropped
// incremented) when the subscriber falls behind, so a slow consumer never
// blocks the radio.
type Subscription struct {
	C       chan Event
	Dropped atomic.Uint64
	bus     *Bus
	filter  func(Event) bool
}

// New creates a bus.
func New() *Bus { return &Bus{subs: map[*Subscription]struct{}{}} }

// Subscribe registers a subscriber with the given buffer; filter may be nil.
func (b *Bus) Subscribe(buffer int, filter func(Event) bool) *Subscription {
	s := &Subscription{C: make(chan Event, buffer), bus: b, filter: filter}
	b.mu.Lock()
	b.subs[s] = struct{}{}
	b.mu.Unlock()
	return s
}

// Close unregisters the subscription and closes C.
func (s *Subscription) Close() {
	s.bus.mu.Lock()
	if _, ok := s.bus.subs[s]; ok {
		delete(s.bus.subs, s)
		close(s.C)
	}
	s.bus.mu.Unlock()
}

// Publish sends an event to all subscribers.
func (b *Bus) Publish(typ string, data any) { b.PublishPerm(typ, "", data) }

// PublishPerm sends an event visible only to holders of perm.
func (b *Bus) PublishPerm(typ, perm string, data any) {
	e := Event{Seq: b.seq.Add(1), Type: typ, TS: time.Now().UTC(), Data: data, Perm: perm}
	b.mu.RLock()
	defer b.mu.RUnlock()
	for s := range b.subs {
		if s.filter != nil && !s.filter(e) {
			continue
		}
		select {
		case s.C <- e:
		default:
			s.Dropped.Add(1)
		}
	}
}
