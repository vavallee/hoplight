// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package fanout

import (
	"context"
	"crypto/ed25519"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/eclipse/paho.mqtt.golang/packets"
	"github.com/gorilla/websocket"

	"github.com/vavallee/hoplight/internal/meshcore/protocol"
	"github.com/vavallee/hoplight/internal/radio"
	"github.com/vavallee/hoplight/internal/store"
)

type fakeRadio struct {
	prv   ed25519.PrivateKey
	state radio.State
}

func newFakeRadio(t *testing.T) *fakeRadio {
	t.Helper()
	pub, prv, err := ed25519.GenerateKey(nil)
	if err != nil {
		t.Fatal(err)
	}
	self := &protocol.SelfInfo{Name: "observer-1", PublicKeyHex: hex.EncodeToString(pub), FreqKHz: 869618, BandwidthHz: 62500, SF: 8, CR: 5}
	copy(self.PublicKey[:], pub)
	return &fakeRadio{prv: prv, state: radio.State{State: radio.StateConnected, Self: self,
		Device: &protocol.DeviceInfo{Model: "Heltec V4", FirmwareVersion: "v1.9.0", BuildDate: "1 Dec 2026"}}}
}

func (f *fakeRadio) State() radio.State { return f.state }
func (f *fakeRadio) LastStats() map[string]any {
	return map[string]any{"core": &protocol.CoreStats{BatteryMV: 4100, ErrFlags: 2}}
}
func (f *fakeRadio) Sign(_ context.Context, b []byte) ([]byte, error) {
	return ed25519.Sign(f.prv, b), nil
}

type published struct {
	topic  string
	retain bool
	body   map[string]any
}

type fakeBroker struct {
	srv      *httptest.Server
	connects chan *packets.ConnectPacket
	messages chan published
}

// newFakeBroker speaks enough MQTT 3.1.1 over a TLS WebSocket to log a
// client in and record what it publishes.
func newFakeBroker(t *testing.T) *fakeBroker {
	t.Helper()
	b := &fakeBroker{connects: make(chan *packets.ConnectPacket, 8), messages: make(chan published, 32)}
	up := websocket.Upgrader{Subprotocols: []string{"mqtt"}}
	b.srv = httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ws, err := up.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		conn := &wsConn{Conn: ws}
		defer func() { _ = ws.Close() }()
		for {
			p, err := packets.ReadPacket(conn)
			if err != nil {
				return
			}
			switch p := p.(type) {
			case *packets.ConnectPacket:
				b.connects <- p
				_ = packets.NewControlPacket(packets.Connack).Write(conn)
			case *packets.PublishPacket:
				m := published{topic: p.TopicName, retain: p.Retain}
				_ = json.Unmarshal(p.Payload, &m.body)
				b.messages <- m
			case *packets.PingreqPacket:
				_ = packets.NewControlPacket(packets.Pingresp).Write(conn)
			case *packets.DisconnectPacket:
				return
			}
		}
	}))
	t.Cleanup(b.srv.Close)
	return b
}

// sink builds a community sink that trusts and may dial the fake broker.
func (b *fakeBroker) sink(t *testing.T, r Radio) *communitySink {
	t.Helper()
	cfg, _ := json.Marshal(CommunityConfig{Broker: "wss://" + b.srv.Listener.Addr().String(), IATA: "sea", Audience: "broker.example"})
	s, err := newCommunity(cfg, Policy{}, r, "HopLight/test", slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	pool := x509.NewCertPool()
	pool.AddCert(b.srv.Certificate())
	s.tlsConfig = &tls.Config{MinVersion: tls.VersionTLS12, RootCAs: pool}
	s.dialContext = (&net.Dialer{}).DialContext
	return s
}

func receive[T any](t *testing.T, c chan T, what string) T {
	t.Helper()
	select {
	case v := <-c:
		return v
	case <-time.After(5 * time.Second):
		t.Fatalf("timed out waiting for %s", what)
	}
	var zero T
	return zero
}

func TestCommunityFeed(t *testing.T) {
	r, b := newFakeRadio(t), newFakeBroker(t)
	s := b.sink(t, r)
	states := make(chan string, 8)
	s.start(func(msg string) { states <- msg })
	closed := false
	defer func() {
		if !closed {
			s.close()
		}
	}()

	pub := strings.ToUpper(r.state.Self.PublicKeyHex)
	c := receive(t, b.connects, "login")
	if c.Username != "v1_"+pub {
		t.Fatalf("username %q", c.Username)
	}
	parts := strings.Split(string(c.Password), ".")
	if len(parts) != 3 {
		t.Fatalf("token has %d parts", len(parts))
	}
	sig, err := hex.DecodeString(parts[2])
	if err != nil || !ed25519.Verify(r.state.Self.PublicKey[:], []byte(parts[0]+"."+parts[1]), sig) {
		t.Fatal("token signature does not verify")
	}
	raw, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		t.Fatal(err)
	}
	var claims struct {
		PublicKey, Aud, Owner, Client string
		IAT, Exp                      int64
	}
	if err := json.Unmarshal(raw, &claims); err != nil {
		t.Fatal(err)
	}
	if claims.PublicKey != pub || claims.Owner != pub || claims.Aud != "broker.example" || claims.Client != "HopLight/test" || claims.Exp-claims.IAT != 55*60 {
		t.Fatalf("claims %+v", claims)
	}
	if !c.WillFlag || !c.WillRetain || c.WillTopic != "meshcore/SEA/"+pub+"/status" || !strings.Contains(string(c.WillMessage), `"offline"`) {
		t.Fatalf("will %q %s", c.WillTopic, c.WillMessage)
	}
	if got := receive(t, states, "state"); got != "" {
		t.Fatalf("reported %q", got)
	}

	st := receive(t, b.messages, "online status")
	if st.topic != "meshcore/SEA/"+pub+"/status" || !st.retain || st.body["status"] != "online" || st.body["origin"] != "observer-1" ||
		st.body["radio"] != "869.618,62.5,8,5" || st.body["firmware_version"] != "v1.9.0 (Build: 1 Dec 2026)" {
		t.Fatalf("status %+v", st)
	}
	if stats := st.body["stats"].(map[string]any); stats["battery_mv"] != 4100.0 || stats["errors"] != 2.0 {
		t.Fatalf("stats %v", stats)
	}

	// A direct-routed text packet with a two-hop path.
	frame := []byte{0x0A, 0x02, 0xAB, 0xCD, 0x11, 0x22, 0x33, 0x44}
	snr, rssi := -3.25, -91
	at := time.Date(2026, 12, 10, 17, 50, 40, 0, time.UTC)
	env := &Envelope{Event: SelPacket, Data: radio.PacketEvent{Packet: &store.Packet{Raw: frame, SNR: &snr, RSSI: &rssi, ReceivedAt: at.UnixMilli()}}}
	eventually(t, func() bool { return s.current() != nil })
	if err := s.deliver(context.Background(), env); err != nil {
		t.Fatal(err)
	}
	m := receive(t, b.messages, "packet")
	want := map[string]any{
		"origin": "observer-1", "origin_id": pub, "type": "PACKET", "direction": "rx", "route": "D", "packet_type": "2",
		"path": "ab,cd", "raw": "0A02ABCD11223344", "len": "8", "payload_len": "4", "SNR": -3.25, "RSSI": -91.0,
		"timestamp": "2026-12-10T17:50:40.000000Z", "time": "17:50:40", "date": "10/12/2026",
	}
	if m.topic != "meshcore/SEA/"+pub+"/packets" || m.retain {
		t.Fatalf("packet topic %q retain %v", m.topic, m.retain)
	}
	for k, v := range want {
		if m.body[k] != v {
			t.Errorf("%s = %v, want %v", k, m.body[k], v)
		}
	}
	if h, _ := m.body["hash"].(string); len(h) != 16 {
		t.Errorf("hash %v", m.body["hash"])
	}

	s.close()
	closed = true
	if off := receive(t, b.messages, "offline status"); off.body["status"] != "offline" || !off.retain {
		t.Fatalf("offline %+v", off)
	}
}

func eventually(t *testing.T, fn func() bool) {
	t.Helper()
	for deadline := time.Now().Add(5 * time.Second); !fn(); time.Sleep(5 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("timed out")
		}
	}
}

// Packets heard while disconnected must not overwrite the connection error.
func TestCommunityFeedDropsWhileDisconnected(t *testing.T) {
	s := newFakeBroker(t).sink(t, newFakeRadio(t))
	env := &Envelope{Event: SelPacket, Data: radio.PacketEvent{Packet: &store.Packet{Raw: []byte{0x0A, 0x00, 0x11}}}}
	if err := s.deliver(context.Background(), env); !errors.Is(err, errDropped) {
		t.Fatalf("got %v", err)
	}
}

// A test must log in and publish nothing: the feed is public.
func TestCommunityFeedTestPublishesNothing(t *testing.T) {
	b := newFakeBroker(t)
	s := b.sink(t, newFakeRadio(t))
	if err := s.deliver(context.Background(), &Envelope{Event: "test"}); err != nil {
		t.Fatal(err)
	}
	if c := receive(t, b.connects, "login"); c.WillFlag {
		t.Error("test login left a will")
	}
	select {
	case m := <-b.messages:
		t.Fatalf("test published %+v", m)
	case <-time.After(200 * time.Millisecond):
	}
}

func TestCommunityTopic(t *testing.T) {
	r := newFakeRadio(t)
	for name, tc := range map[string]struct{ cfg, want string }{
		"default root":    {`{"broker":"wss://mqtt.example:443","iata":"sea"}`, "meshcore/SEA/K/packets"},
		"any region name": {`{"broker":"wss://mqtt.example:443","iata":"north-1"}`, "meshcore/NORTH-1/K/packets"},
		"custom root":     {`{"broker":"wss://mqtt.example:443","iata":"SEA","topic_root":"testnet"}`, "testnet/SEA/K/packets"},
		"nested root":     {`{"broker":"wss://mqtt.example:443","iata":"SEA","topic_root":" mesh/test "}`, "mesh/test/SEA/K/packets"},
	} {
		s, err := newCommunity([]byte(tc.cfg), Policy{}, r, "v", slog.Default())
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if got := s.topic("K", "packets"); got != tc.want {
			t.Errorf("%s: topic %q, want %q", name, got, tc.want)
		}
	}
}

func TestCommunityConfig(t *testing.T) {
	r := newFakeRadio(t)
	for name, cfg := range map[string]string{
		"plain websocket":   `{"broker":"ws://mqtt.example:443","iata":"SEA"}`,
		"no region":         `{"broker":"wss://mqtt.example:443"}`,
		"wildcard region":   `{"broker":"wss://mqtt.example:443","iata":"SE+"}`,
		"multi-level":       `{"broker":"wss://mqtt.example:443","iata":"#"}`,
		"region separator":  `{"broker":"wss://mqtt.example:443","iata":"SEA/ns"}`,
		"control in region": "{\"broker\":\"wss://mqtt.example:443\",\"iata\":\"SE\\u0000\"}",
		"long region":       `{"broker":"wss://mqtt.example:443","iata":"` + strings.Repeat("A", 33) + `"}`,
		"wildcard root":     `{"broker":"wss://mqtt.example:443","iata":"SEA","topic_root":"mesh/#"}`,
		"plus in root":      `{"broker":"wss://mqtt.example:443","iata":"SEA","topic_root":"a+b"}`,
		"leading slash":     `{"broker":"wss://mqtt.example:443","iata":"SEA","topic_root":"/mesh"}`,
		"empty segment":     `{"broker":"wss://mqtt.example:443","iata":"SEA","topic_root":"mesh//test"}`,
		"long root":         `{"broker":"wss://mqtt.example:443","iata":"SEA","topic_root":"` + strings.Repeat("a", 65) + `"}`,
		"unknown settings":  `{"broker":"wss://mqtt.example:443","iata":"SEA","password":"x"}`,
	} {
		if _, err := newCommunity([]byte(cfg), Policy{}, r, "v", slog.Default()); err == nil {
			t.Errorf("%s accepted", name)
		}
	}
	// The egress policy applies to the feed's own WebSocket dialer.
	b := newFakeBroker(t)
	s := b.sink(t, r)
	s.dialContext = Policy{}.Dialer().DialContext
	if err := s.deliver(context.Background(), &Envelope{Event: "test"}); err == nil || !strings.Contains(err.Error(), "egress") {
		t.Fatalf("loopback broker: %v", err)
	}
}
