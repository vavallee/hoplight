// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

// Package radio owns the session with the companion radio: it connects and
// reconnects, synchronises contacts/channels/messages into the store, ingests
// every packet the radio hears, and exposes the operations the API uses.
package radio

import (
	"context"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"sync"
	"sync/atomic"
	"time"

	"github.com/vavallee/hoplight/internal/config"
	"github.com/vavallee/hoplight/internal/events"
	"github.com/vavallee/hoplight/internal/hops"
	"github.com/vavallee/hoplight/internal/meshcore/client"
	"github.com/vavallee/hoplight/internal/meshcore/packet"
	"github.com/vavallee/hoplight/internal/meshcore/protocol"
	"github.com/vavallee/hoplight/internal/meshcore/transport"
	"github.com/vavallee/hoplight/internal/store"
)

// Connection states.
const (
	StateDisabled     = "disabled"
	StateDisconnected = "disconnected"
	StateConnecting   = "connecting"
	StateSyncing      = "syncing"
	StateConnected    = "connected"
	StatePaused       = "paused"
)

// State is the externally visible radio status.
type State struct {
	State      string                `json:"state"`
	Endpoint   string                `json:"endpoint"`
	Since      time.Time             `json:"since"`
	Error      string                `json:"error,omitempty"`
	Device     *protocol.DeviceInfo  `json:"device,omitempty"`
	Self       *protocol.SelfInfo    `json:"self,omitempty"`
	Battery    *protocol.BattStorage `json:"battery,omitempty"`
	LastRxAt   *time.Time            `json:"last_rx_at,omitempty"`
	Reconnects int                   `json:"reconnects"`
}

// Dialer opens a connection to the radio.
type Dialer func(ctx context.Context) (transport.Conn, error)

// Service manages the radio.
type Service struct {
	resolverMu sync.Mutex
	resolver   *hops.Resolver
	resolverAt time.Time

	cfg   config.RadioConfig
	store *store.Store
	bus   *events.Bus
	log   *slog.Logger
	dial  Dialer

	mu      sync.RWMutex
	cli     *client.Client
	state   State
	paused  bool
	wake    chan struct{}
	pushes  chan []byte
	syncing bool
	resync  bool

	keysMu   sync.RWMutex
	channels map[byte][]store.Channel // by channel hash, for RX decryption

	statsMu   sync.Mutex
	lastStats map[string]any

	slotMu sync.Mutex // channel slot assignment
	signMu sync.Mutex // the radio has one signing buffer
	tx     pacer

	cliw   cliWaiters // pending remote CLI replies
	cliSeq atomic.Uint32

	// clockSynced guards every place the host's time is sent out: radios only
	// move their clocks forward, so a host that is ahead cannot be undone.
	clockSynced func() bool
}

// New creates the service. dial may be nil when the transport is "none".
func New(cfg config.RadioConfig, st *store.Store, bus *events.Bus, log *slog.Logger, dial Dialer) *Service {
	s := &Service{cfg: cfg, store: st, bus: bus, log: log, dial: dial, wake: make(chan struct{}, 1), channels: map[byte][]store.Channel{}, lastStats: map[string]any{}, clockSynced: hostClockSynced}
	s.cliSeq.Store(randU32())
	s.state = State{State: StateDisconnected, Since: time.Now().UTC(), Endpoint: endpoint(cfg)}
	if dial == nil {
		s.state.State = StateDisabled
	}
	return s
}

func endpoint(cfg config.RadioConfig) string {
	switch cfg.Transport {
	case "tcp":
		return "tcp://" + cfg.TCPAddr
	case "serial":
		return "serial://" + cfg.SerialPort
	case "sim":
		return "simulator"
	}
	return "none"
}

// DefaultDialer builds a dialer from configuration.
func DefaultDialer(cfg config.RadioConfig) Dialer {
	switch cfg.Transport {
	case "tcp":
		return func(ctx context.Context) (transport.Conn, error) { return transport.DialTCP(ctx, cfg.TCPAddr) }
	case "serial":
		return func(context.Context) (transport.Conn, error) {
			return transport.OpenSerial(cfg.SerialPort, cfg.SerialBaud)
		}
	}
	return nil
}

// State returns a snapshot of the radio state.
func (s *Service) State() State {
	s.mu.RLock()
	defer s.mu.RUnlock()
	st := s.state
	if s.cli != nil {
		t := s.cli.LastRx().UTC()
		st.LastRxAt = &t
	}
	return st
}

func (s *Service) setState(fn func(*State)) {
	s.mu.Lock()
	prev := s.state.State
	fn(&s.state)
	if s.state.State != prev {
		s.state.Since = time.Now().UTC()
	}
	st := s.state
	s.mu.Unlock()
	s.bus.Publish(events.RadioStatus, st)
}

// ErrNotConnected is returned by operations while the radio is offline.
var ErrNotConnected = errors.New("radio is not connected")

// client returns the active session or ErrNotConnected.
func (s *Service) client() (*client.Client, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if s.cli == nil || s.state.State == StateConnecting {
		return nil, ErrNotConnected
	}
	return s.cli, nil
}

// Run connects and keeps the session alive until ctx ends.
func (s *Service) Run(ctx context.Context) {
	if s.dial == nil {
		s.log.Info("radio transport disabled")
		<-ctx.Done()
		return
	}
	if err := s.loadKeyring(ctx); err != nil {
		s.log.Error("load channels", "err", err)
	}
	if s.cfg.RepeaterPoll > 0 {
		go s.pollRepeaters(ctx, s.cfg.RepeaterPoll, 2*time.Minute)
	}
	backoff := time.Second
	for ctx.Err() == nil {
		s.mu.RLock()
		paused := s.paused
		s.mu.RUnlock()
		if paused {
			s.setState(func(st *State) { st.State = StatePaused; st.Error = "" })
			select {
			case <-ctx.Done():
				return
			case <-s.wake:
				continue
			}
		}
		s.setState(func(st *State) { st.State = StateConnecting })
		err := s.session(ctx)
		if ctx.Err() != nil {
			return
		}
		msg := ""
		if err != nil {
			msg = err.Error()
			s.log.Warn("radio session ended", "err", err, "retry_in", backoff)
		}
		s.setState(func(st *State) { st.State = StateDisconnected; st.Error = msg; st.Reconnects++ })
		select {
		case <-ctx.Done():
			return
		case <-s.wake:
			backoff = time.Second
		case <-time.After(backoff):
			backoff *= 2
			if backoff > 30*time.Second {
				backoff = 30 * time.Second
			}
		}
	}
}

// session runs one connection until it fails.
func (s *Service) session(ctx context.Context) error {
	dctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	conn, err := s.dial(dctx)
	cancel()
	if err != nil {
		return fmt.Errorf("connect %s: %w", endpoint(s.cfg), err)
	}
	pushes := make(chan []byte, 256)
	cli := client.New(conn, s.log.With("radio", conn.Describe()), func(f []byte) {
		select {
		case pushes <- f:
		default:
			s.log.Warn("push queue full; dropping push", "code", fmt.Sprintf("0x%02x", f[0]))
		}
	})
	// Deferred first so that it runs last: the session's goroutines are done
	// with the store before the session returns.
	var wg sync.WaitGroup
	defer wg.Wait()
	defer func() { _ = cli.Close() }()

	sctx, scancel := context.WithCancel(ctx)
	defer scancel()
	go func() {
		select {
		case <-cli.Done():
			scancel()
		case <-sctx.Done():
		}
	}()

	s.mu.Lock()
	s.cli = cli
	s.pushes = pushes
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		s.cli = nil
		s.mu.Unlock()
	}()

	s.setState(func(st *State) { st.State = StateSyncing; st.Error = "" })
	// Push processing runs concurrently with the initial sync, because sync
	// waits on replies that pushes may interleave with.
	wg.Go(func() { s.pushWorker(sctx, cli, pushes) })

	if err := s.handshake(sctx, cli); err != nil {
		return err
	}
	if err := s.fullSync(sctx, cli); err != nil {
		return err
	}
	s.setState(func(st *State) { st.State = StateConnected })
	s.log.Info("radio connected", "endpoint", conn.Describe())
	wg.Go(func() { s.sampler(sctx, cli) })

	<-sctx.Done()
	if err := cli.Err(); err != nil && !errors.Is(err, client.ErrClosed) {
		return err
	}
	return ctx.Err()
}

func (s *Service) handshake(ctx context.Context, cli *client.Client) error {
	f, err := cli.Do(ctx, protocol.DeviceQuery(3))
	if err != nil {
		return fmt.Errorf("device query: %w", err)
	}
	dev, err := protocol.ParseDeviceInfo(f)
	if err != nil {
		return fmt.Errorf("device info: %w", err)
	}
	f, err = cli.Do(ctx, protocol.AppStart("HopLight"))
	if err != nil {
		return fmt.Errorf("app start: %w", err)
	}
	self, err := protocol.ParseSelfInfo(f)
	if err != nil {
		return fmt.Errorf("self info: %w", err)
	}
	s.setState(func(st *State) { st.Device = dev; st.Self = self })
	s.bus.Publish(events.RadioInfo, map[string]any{"device": dev, "self": self})

	if s.cfg.ClockSync && !s.clockSynced() {
		s.log.Warn("host clock is not synchronised; not setting the radio clock")
	} else if s.cfg.ClockSync {
		if _, err := cli.Do(ctx, protocol.SetDeviceTime(uint32(time.Now().Unix()))); err != nil { //nolint:gosec
			var de *protocol.DeviceError
			if errors.As(err, &de) && de.Code == protocol.ErrIllegalArg {
				s.log.Warn("radio clock is ahead of host clock; the protocol cannot move it backwards")
			} else {
				return fmt.Errorf("set time: %w", err)
			}
		}
	}
	if f, err := cli.Do(ctx, protocol.Simple(protocol.CmdGetBattAndStorage)); err == nil {
		if b, err := protocol.ParseBattStorage(f); err == nil {
			s.setState(func(st *State) { st.Battery = b })
		}
	}
	return nil
}

// fullSync loads contacts and channel slots, then drains queued messages.
func (s *Service) fullSync(ctx context.Context, cli *client.Client) error {
	if err := s.syncContacts(ctx, cli); err != nil {
		return err
	}
	if err := s.syncChannels(ctx, cli); err != nil {
		return err
	}
	s.drainMessages(ctx, cli)
	return nil
}

func (s *Service) syncContacts(ctx context.Context, cli *client.Client) error {
	cs, _, err := cli.GetContacts(ctx, 0)
	if err != nil {
		return fmt.Errorf("contacts: %w", err)
	}
	if err := s.store.ClearOnRadio(ctx); err != nil {
		return err
	}
	for _, c := range cs {
		sc, err := s.store.UpsertRadioContact(ctx, radioContact(c))
		if err != nil {
			return err
		}
		s.bus.Publish(events.ContactUpserted, sc)
	}
	s.log.Info("contacts synced", "count", len(cs))
	return nil
}

func radioContact(c *protocol.Contact) store.ContactFromRadio {
	pl := int(c.OutPathLen)
	if c.OutPathLen == protocol.OutPathUnknown {
		pl = -1
	}
	return store.ContactFromRadio{
		PublicKey: hex.EncodeToString(c.PublicKey[:]), Name: c.Name, Type: int(c.Type), Flags: int(c.Flags),
		OutPathLen: pl, OutPath: hex.EncodeToString(c.OutPath), LastAdvert: int64(c.LastAdvert), Lat: c.Lat, Lon: c.Lon, LastMod: int64(c.LastMod),
	}
}

func (s *Service) syncChannels(ctx context.Context, cli *client.Client) error {
	dev := s.State().Device
	max := 8
	if dev != nil && dev.MaxChannels > 0 {
		max = dev.MaxChannels
	}
	if err := s.store.ClearChannelSlotsFrom(ctx, max); err != nil {
		return err
	}
	for i := 0; i < max; i++ {
		f, err := cli.Do(ctx, protocol.GetChannel(byte(i))) //nolint:gosec
		if err != nil {
			var de *protocol.DeviceError
			if errors.As(err, &de) && de.Code == protocol.ErrNotFound {
				break
			}
			return fmt.Errorf("channel %d: %w", i, err)
		}
		ci, err := protocol.ParseChannelInfo(f)
		if err != nil {
			return err
		}
		idx := i
		if ci.Empty() {
			if old, err := s.store.ChannelByRadioIndex(ctx, i); err == nil {
				_ = s.store.SetChannelRadioIndex(ctx, old.ID, nil)
			}
			continue
		}
		ch, err := s.store.UpsertChannel(ctx, ci.Name, ci.Secret[:], int(packet.ChannelHash(ci.Secret[:])), &idx)
		if err != nil {
			return err
		}
		s.bus.Publish(events.ChannelUpserted, channelView(ch, false))
	}
	return s.loadKeyring(ctx)
}

// loadKeyring rebuilds the channel-hash index used to decrypt RX packets.
func (s *Service) loadKeyring(ctx context.Context) error {
	chs, err := s.store.ListChannels(ctx)
	if err != nil {
		return err
	}
	m := map[byte][]store.Channel{}
	for _, c := range chs {
		h := packet.ChannelHash(c.Secret)
		m[h] = append(m[h], c)
	}
	s.keysMu.Lock()
	s.channels = m
	s.keysMu.Unlock()
	return nil
}

// idleProbe is how long the radio may be silent before it is asked for the
// time. A radio that does not answer ends the session.
const idleProbe = 15 * time.Second

// sampler records radio stats every minute and probes a quiet link, which is
// how a dead USB or TCP connection is noticed.
func (s *Service) sampler(ctx context.Context, cli *client.Client) {
	s.sample(ctx, cli)
	t := time.NewTicker(60 * time.Second)
	defer t.Stop()
	probe := time.NewTicker(idleProbe / 4)
	defer probe.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			s.sample(ctx, cli)
		case <-probe.C:
			if time.Since(cli.LastRx()) >= idleProbe {
				_, _ = cli.Do(ctx, protocol.Simple(protocol.CmdGetDeviceTime))
			}
		}
	}
}

func (s *Service) sample(ctx context.Context, cli *client.Client) {
	r := store.RadioSample{TS: time.Now().UnixMilli()}
	data := map[string]any{}
	failures := 0
	for _, kind := range []byte{protocol.StatsCore, protocol.StatsRadio, protocol.StatsPackets} {
		f, err := cli.Do(ctx, protocol.GetStats(kind))
		if err != nil {
			var de *protocol.DeviceError
			if errors.As(err, &de) {
				continue // older firmware without stats frames
			}
			failures++
			continue
		}
		v, err := protocol.ParseStats(f)
		if err != nil {
			continue
		}
		switch st := v.(type) {
		case *protocol.CoreStats:
			data["core"] = st
			r.BatteryMV = &st.BatteryMV
		case *protocol.RadioStats:
			data["radio"] = st
			r.NoiseFloor, r.LastRSSI, r.LastSNR = &st.NoiseFloor, &st.LastRSSI, &st.LastSNR
			tx, rx := int64(st.TxAirSecs), int64(st.RxAirSecs)
			r.TxAirSecs, r.RxAirSecs = &tx, &rx
		case *protocol.PacketStats:
			data["packets"] = st
		}
	}
	if failures == 3 {
		s.log.Warn("radio did not answer stats requests; closing session")
		_ = cli.Close()
		return
	}
	if len(data) == 0 {
		return
	}
	r.Data, _ = jsonMarshal(data)
	if err := s.store.InsertRadioSample(ctx, r); err != nil {
		s.log.Error("store radio sample", "err", err)
	}
	s.statsMu.Lock()
	s.lastStats = data
	s.statsMu.Unlock()
	s.bus.Publish(events.RadioStats, r)
}

// LastStats returns the most recent stats sample.
func (s *Service) LastStats() map[string]any {
	s.statsMu.Lock()
	defer s.statsMu.Unlock()
	return s.lastStats
}

// Reconnect drops the session (if any) and connects again immediately.
func (s *Service) Reconnect() {
	s.mu.Lock()
	s.paused = false
	cli := s.cli
	s.mu.Unlock()
	if cli != nil {
		_ = cli.Close()
	}
	select {
	case s.wake <- struct{}{}:
	default:
	}
}

// Disconnect drops the session and stays disconnected until Reconnect,
// freeing the radio's single TCP slot for another client.
func (s *Service) Disconnect() {
	s.mu.Lock()
	s.paused = true
	cli := s.cli
	s.mu.Unlock()
	if cli != nil {
		_ = cli.Close()
	}
	select {
	case s.wake <- struct{}{}:
	default:
	}
}
