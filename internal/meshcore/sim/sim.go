// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

// Package sim is an in-process simulated MeshCore companion radio. It speaks
// the companion protocol over a transport.Conn and backs it with a synthetic
// mesh: real Ed25519 node identities, a random repeater topology with per-link
// SNR, signed adverts, encrypted channel traffic, and remote nodes that answer
// logins, status/telemetry/neighbour/ACL/owner requests, CLI commands, traces
// and path discoveries consistently with that topology.
//
// It is used by tests and by HopLight's demo mode. World generation is
// deterministic for a given Options.Seed; timing is not.
package sim

import (
	"context"
	"io"
	"math/rand/v2"
	"net"
	"sync"
	"time"

	"github.com/vavallee/hoplight/internal/meshcore/packet"
	"github.com/vavallee/hoplight/internal/meshcore/protocol"
	"github.com/vavallee/hoplight/internal/meshcore/transport"
)

// Options configures a simulated radio. The zero value is usable.
type Options struct {
	// Seed makes the generated network reproducible.
	Seed uint64
	// Nodes is the number of mesh nodes besides the companion (default 25).
	Nodes int
	// CenterLat/CenterLon place the companion; nodes are scattered within
	// ~20 km. Both zero selects 45.50, -73.57.
	CenterLat, CenterLon float64
	// Name is the companion's advert name (default "HopLight Sim").
	Name string

	// Traffic enables background RX traffic (adverts, channel chatter, DMs,
	// assorted packets) and auto-replies from chat nodes.
	Traffic bool
	// TrafficInterval is the mean gap between background events (default 4s).
	TrafficInterval time.Duration

	// HopDelay is the simulated one-way latency per hop for mesh requests
	// (default 60ms). Tests set it to ~1ms.
	HopDelay time.Duration
	// LossRate is the probability that a mesh request to a node three or more
	// hops away goes unanswered (default 0; demo mode uses ~0.1).
	LossRate float64

	// AdminPassword logs in to repeaters/rooms/sensors as admin (default
	// "password"); GuestPassword as read-only (default "guest"). Any other
	// password gets no reply, like the firmware.
	AdminPassword string
	GuestPassword string
	// RequireLogin makes remote nodes ignore status/telemetry/neighbour/owner
	// requests until logged in, as real repeaters do for unknown clients.
	// ACL and CLI always require an admin login.
	RequireLogin bool
	// Scenarios adds the repeater-workbench scenario nodes (see ScenarioInfo):
	// a direct repeater with six zero-hop neighbours, a remote repeater
	// behind two relays, a silent one and a never-contacted one, and makes
	// every node's figures follow a day/night model with time-varying links.
	// Off by default: the ordinary world and its behaviour are unchanged.
	Scenarios bool
	// Clock supplies the time the scenario model runs on (default time.Now).
	Clock func() time.Time

	// StoredFraction is the share of nodes stored as radio contacts
	// (default 0.7).
	StoredFraction float64
}

func (o *Options) defaults() {
	if o.Nodes <= 0 {
		o.Nodes = 25
	}
	if o.CenterLat == 0 && o.CenterLon == 0 {
		o.CenterLat, o.CenterLon = 45.50, -73.57
	}
	if o.Name == "" {
		o.Name = "HopLight Sim"
	}
	if o.TrafficInterval <= 0 {
		o.TrafficInterval = 4 * time.Second
	}
	if o.HopDelay <= 0 {
		o.HopDelay = 60 * time.Millisecond
	}
	if o.AdminPassword == "" {
		o.AdminPassword = "password"
	}
	if o.GuestPassword == "" {
		o.GuestPassword = "guest"
	}
	if o.StoredFraction <= 0 || o.StoredFraction > 1 {
		o.StoredFraction = 0.7
	}
}

const (
	maxContacts  = 350
	maxChannels  = 8
	fwVerCode    = 14
	fwVersion    = "v1.19.0-sim"
	fwBuildDate  = "01 Nov 2026"
	deviceModel  = "HopLight Simulator"
	maxTxPower   = 22
	maxSignBytes = 8 * 1024
)

type storedContact struct {
	pub        [32]byte
	typ        byte
	flags      byte
	outPathLen byte
	outPath    []byte
	name       string
	lastAdvert uint32
	lat, lon   float64
	lastMod    uint32
}

type channelSlot struct {
	name   string
	secret [16]byte
}

func (c channelSlot) empty() bool { return c.name == "" && c.secret == [16]byte{} }

type prefs struct {
	name           string
	lat, lon       float64
	txPower        int8
	multiAcks      byte
	advertLoc      byte
	telemetry      byte // env<<4 | loc<<2 | base
	manualAdd      byte
	freqKHz        uint32
	bwHz           uint32
	sf, cr         byte
	clientRepeat   bool
	pathHashMode   byte
	blePin         uint32
	rxDelayBase    uint32 // x1000
	airtimeFactor  uint32 // x1000
	autoaddConfig  byte
	autoaddMaxHops byte
	scopeName      string
	scopeKey       [16]byte
}

type counters struct {
	recv, sent, sentFlood, sentDirect, recvFlood, recvDirect, recvErrors uint32
	txAirMS, rxAirMS                                                     uint64
	lastRSSI                                                             int8
	lastSNR                                                              float64
}

// Radio is a simulated companion radio and the mesh around it.
type Radio struct {
	opts Options

	mu       sync.Mutex
	rng      *rand.Rand
	w        *world
	self     identity
	prefs    prefs
	contacts []*storedContact
	channels [maxChannels]channelSlot
	queue    [][]byte // offline message queue (SYNC_NEXT_MESSAGE)
	appVer   byte
	clockOff int64 // device RTC = host time + clockOff
	lastTime uint32
	start    time.Time
	conn     *conn
	connSeq  int
	stats    counters
	sessions map[[32]byte]byte // logged-in nodes → ACL permissions
	signBuf  []byte
	signing  bool
	vars     [][2]string // custom vars, ordered
	heard    map[[32]byte]uint32
}

// New builds a simulated radio. The network is generated immediately.
func New(opts Options) *Radio {
	opts.defaults()
	rng := rand.New(rand.NewPCG(opts.Seed, opts.Seed^0x9e3779b97f4a7c15)) //nolint:gosec // simulation, not crypto
	r := &Radio{
		opts:     opts,
		rng:      rng,
		start:    time.Now(),
		sessions: map[[32]byte]byte{},
		heard:    map[[32]byte]uint32{},
		// A board without a set clock runs well behind real time.
		clockOff: -int64(30 * 86400),
		vars:     [][2]string{{"gps", "0"}, {"gps_interval", "900"}},
	}
	r.w = buildWorld(rng, opts, opts.Name)
	if r.w.scen != nil {
		r.w.nowFn = r.now
		day := r.now().UTC().Truncate(24 * time.Hour)
		r.w.scen.moveAt = day.Add(-6*24*time.Hour + 14*time.Hour)
	}
	r.self = r.w.nodes[0].id
	r.prefs = prefs{
		name: opts.Name, lat: opts.CenterLat, lon: opts.CenterLon, txPower: maxTxPower,
		freqKHz: 910525, bwHz: 62500, sf: 7, cr: 5, airtimeFactor: 1000,
	}
	r.channels[0] = channelSlot{name: "Public", secret: protocol.PublicChannelSecret}
	r.channels[1] = channelSlot{name: "#test", secret: packet.HashtagChannelKey("#test")}

	now := uint32(r.now().Unix()) //nolint:gosec
	for _, nd := range r.w.nodes[1:] {
		nd.advertAt = now - uint32(60+rng.IntN(48*3600)) //nolint:gosec
		if nd.scen {
			r.storeScenarioNode(nd, now)
			continue
		}
		if rng.Float64() >= opts.StoredFraction {
			continue
		}
		c := r.contactFromNode(nd)
		c.lastMod = nd.advertAt + uint32(rng.IntN(600)) //nolint:gosec
		if nd.reachable && rng.Float64() < 0.5 {
			c.outPathLen = byte(nd.hops) //nolint:gosec // <= 63 by construction
			c.outPath = r.w.pathHashes(nd.path)
		}
		r.contacts = append(r.contacts, c)
	}
	r.stats = counters{recv: uint32(500 + rng.IntN(3000)), sent: uint32(40 + rng.IntN(200)), lastRSSI: -98, lastSNR: 6} //nolint:gosec
	r.stats.recvFlood = r.stats.recv * 9 / 10
	r.stats.recvDirect = r.stats.recv - r.stats.recvFlood
	r.stats.sentFlood = r.stats.sent * 2 / 3
	r.stats.sentDirect = r.stats.sent - r.stats.sentFlood
	r.stats.rxAirMS = uint64(r.stats.recv) * 180
	r.stats.txAirMS = uint64(r.stats.sent) * 200
	return r
}

func (r *Radio) contactFromNode(nd *node) *storedContact {
	c := &storedContact{pub: nd.id.pub, typ: nd.typ, outPathLen: protocol.OutPathUnknown, name: nd.name, lastAdvert: nd.advertAt}
	if nd.shareLoc {
		c.lat, c.lon = nd.lat, nd.lon
	}
	return c
}

// NodeInfo describes a simulated node, for tests and diagnostics.
type NodeInfo struct {
	PublicKey [32]byte
	Name      string
	Type      byte
	Lat, Lon  float64
	// Path holds the 1-byte hop hashes from the companion to the node; Hops
	// is its length. Direct means within zero-hop range of the companion.
	Path      []byte
	Hops      int
	Direct    bool
	Reachable bool
	// Stored reports whether the radio currently holds it as a contact.
	Stored bool
	// Neighbours counts graph links (for repeaters: the neighbour table).
	Neighbours int
}

// Nodes lists the simulated mesh nodes (excluding the companion).
func (r *Radio) Nodes() []NodeInfo {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make([]NodeInfo, 0, len(r.w.nodes)-1)
	for _, nd := range r.w.nodes[1:] {
		ni := NodeInfo{PublicKey: nd.id.pub, Name: nd.name, Type: nd.typ, Lat: nd.lat, Lon: nd.lon, Path: r.w.pathHashes(nd.path),
			Hops: nd.hops, Direct: nd.direct, Reachable: nd.reachable, Stored: r.findContact(nd.id.pub[:]) != nil}
		for _, l := range nd.links {
			if nd.typ != protocol.AdvTypeRepeater || r.w.nodes[l].typ == protocol.AdvTypeRepeater {
				ni.Neighbours++
			}
		}
		out = append(out, ni)
	}
	return out
}

// SelfPublicKey returns the companion's current public key.
func (r *Radio) SelfPublicKey() [32]byte {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.self.pub
}

// Dial opens a fresh connection. Like the WiFi firmware, the radio serves
// one client at a time: a new Dial drops the previous connection.
func (r *Radio) Dial(ctx context.Context) (transport.Conn, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	r.mu.Lock()
	if r.conn != nil {
		r.conn.shut(io.EOF)
	}
	r.connSeq++
	c := &conn{r: r, notify: make(chan struct{}, 1), closedCh: make(chan struct{}), seq: r.connSeq}
	r.conn = c
	r.mu.Unlock()
	if r.opts.Traffic {
		go r.trafficLoop(c)
	}
	if r.opts.Scenarios {
		r.mu.Lock()
		r.warmup(c)
		r.mu.Unlock()
	}
	return c, nil
}

// conn is one client connection. Frames from the app are handled
// synchronously inside WriteFrame; frames to the app are queued without
// bound so the radio never blocks on a slow reader.
type conn struct {
	r        *Radio
	seq      int
	mu       sync.Mutex
	q        [][]byte
	notify   chan struct{}
	closed   bool
	closeErr error
	closedCh chan struct{}
}

func (c *conn) ReadFrame() ([]byte, error) {
	for {
		c.mu.Lock()
		if c.closed {
			err := c.closeErr
			c.mu.Unlock()
			return nil, err
		}
		if len(c.q) > 0 {
			f := c.q[0]
			c.q[0] = nil
			c.q = c.q[1:]
			c.mu.Unlock()
			return f, nil
		}
		c.mu.Unlock()
		select {
		case <-c.notify:
		case <-c.closedCh:
		}
	}
}

func (c *conn) WriteFrame(frame []byte) error {
	if len(frame) == 0 {
		return errEmpty
	}
	if len(frame) > transport.MaxFrame {
		return transport.ErrFrameTooLarge
	}
	if c.isClosed() {
		return net.ErrClosed
	}
	f := append([]byte(nil), frame...)
	c.r.handle(c, f)
	return nil
}

func (c *conn) Close() error {
	c.shut(net.ErrClosed)
	c.r.mu.Lock()
	if c.r.conn == c {
		c.r.conn = nil
	}
	c.r.mu.Unlock()
	return nil
}

func (c *conn) Describe() string { return "sim://" + c.r.opts.Name }

func (c *conn) shut(err error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.closed {
		return
	}
	c.closed, c.closeErr, c.q = true, err, nil
	close(c.closedCh)
}

func (c *conn) isClosed() bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.closed
}

// send queues a frame to the app. Frames over the firmware limit indicate a
// simulator bug and are dropped rather than sent malformed.
func (c *conn) send(f []byte) {
	if len(f) == 0 || len(f) > protocol.MaxFrame {
		return
	}
	c.mu.Lock()
	if c.closed {
		c.mu.Unlock()
		return
	}
	c.q = append(c.q, f)
	c.mu.Unlock()
	select {
	case c.notify <- struct{}{}:
	default:
	}
}

type simError string

func (e simError) Error() string { return string(e) }

const errEmpty = simError("empty frame")

// after runs fn (with r.mu held) after d, if c is still the live connection.
func (r *Radio) after(c *conn, d time.Duration, fn func()) {
	time.AfterFunc(d, func() {
		r.mu.Lock()
		defer r.mu.Unlock()
		if c.isClosed() || r.conn != c {
			return
		}
		fn()
	})
}

// deviceNow is the radio's RTC.
func (r *Radio) deviceNow() uint32 {
	return uint32(time.Now().Unix() + r.clockOff) //nolint:gosec
}

// uniqueTime mirrors getCurrentTimeUnique: strictly increasing timestamps.
func (r *Radio) uniqueTime() uint32 {
	t := r.deviceNow()
	if t <= r.lastTime {
		t = r.lastTime + 1
	}
	r.lastTime = t
	return t
}

// hopDelay returns the simulated one-way latency for h hops with jitter.
func (r *Radio) hopDelay(h int) time.Duration {
	d := r.opts.HopDelay * time.Duration(h+1)
	return d + time.Duration(r.rng.Int64N(int64(r.opts.HopDelay)/2+1))
}

// rtt is the round trip for a request to a node h hops away.
func (r *Radio) rtt(h int) time.Duration { return r.hopDelay(h) + r.hopDelay(h) }

// lost decides whether a request to a node h hops away goes unanswered.
func (r *Radio) lost(h int) bool {
	return h >= 3 && r.opts.LossRate > 0 && r.rng.Float64() < r.opts.LossRate
}

// queueMessage adds a frame to the offline queue and tickles the app.
func (r *Radio) queueMessage(f []byte) {
	if len(f) > protocol.MaxFrame {
		f = f[:protocol.MaxFrame]
	}
	if len(r.queue) >= 64 { // firmware OFFLINE_QUEUE_SIZE: drop oldest
		r.queue = r.queue[1:]
	}
	r.queue = append(r.queue, f)
	if r.conn != nil {
		r.conn.send([]byte{protocol.PushMsgWaiting})
	}
}

func (r *Radio) findContact(prefix []byte) *storedContact {
	for _, c := range r.contacts {
		if string(c.pub[:len(prefix)]) == string(prefix) {
			return c
		}
	}
	return nil
}

func (r *Radio) removeContact(pub [32]byte) bool {
	for i, c := range r.contacts {
		if c.pub == pub {
			r.contacts = append(r.contacts[:i], r.contacts[i+1:]...)
			return true
		}
	}
	return false
}
