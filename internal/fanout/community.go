// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package fanout

// The community feed makes HopLight a MeshCore "observer": every packet the
// radio hears is published to a community MQTT broker, where map and analyzer
// sites (CoreScope, LetsMesh and others) combine the reports of many radios.
// Topics and message fields follow meshcore-packet-capture
// (https://github.com/agessaman/meshcore-packet-capture), the format those
// brokers accept.
//
// The broker login is a token naming the radio's public key, signed by the
// radio itself, so HopLight never reads the private key.

import (
	"context"
	"crypto/ed25519"
	"crypto/tls"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"

	mqtt "github.com/eclipse/paho.mqtt.golang"
	"github.com/gorilla/websocket"

	"github.com/vavallee/hoplight/internal/meshcore/packet"
	"github.com/vavallee/hoplight/internal/radio"
)

// Radio is what the community feed needs from the radio service.
type Radio interface {
	State() radio.State
	LastStats() map[string]any
	Sign(ctx context.Context, data []byte) ([]byte, error)
}

const (
	// Some brokers refuse tokens that live longer than an hour.
	tokenLifetime = 55 * time.Minute
	// The connection is remade with a new token before the old one expires.
	tokenRenewAfter = 50 * time.Minute
	statusEvery     = 5 * time.Minute
	retryMin        = 5 * time.Second
	retryMax        = 5 * time.Minute
)

const (
	defaultTopicRoot = "meshcore"
	maxRegionLen     = 32
	maxTopicRootLen  = 64
)

// CommunityConfig publishes received packets to
// <topic root>/<region>/<radio public key>/packets on a community broker.
type CommunityConfig struct {
	Common
	Broker string `json:"broker"` // wss://host:443
	// IATA names the region the radio is in, usually an airport code such as
	// YHZ. Any text that is a valid topic level is accepted, upper-cased.
	IATA string `json:"iata"`
	// TopicRoot is the topic every message is published under; default
	// "meshcore". It may hold "/" to nest levels.
	TopicRoot string `json:"topic_root,omitempty"`
	// Audience names the broker in the signed token; default: the broker host.
	Audience string `json:"audience,omitempty"`
}

type communitySink struct {
	cfg     CommunityConfig
	u       *url.URL
	radio   Radio
	version string
	log     *slog.Logger

	// Replaced by tests, which run a broker on loopback.
	dialContext func(ctx context.Context, network, addr string) (net.Conn, error)
	tlsConfig   *tls.Config

	cancel context.CancelFunc
	done   chan struct{}

	mu      sync.Mutex
	session *communitySession // nil while disconnected
}

// communitySession is one authenticated broker connection.
type communitySession struct {
	client mqtt.Client
	pubkey string // upper-case hex
	origin string // radio name
	lost   chan error
}

func newCommunity(raw json.RawMessage, p Policy, r Radio, version string, log *slog.Logger) (*communitySink, error) {
	var c CommunityConfig
	if err := strictUnmarshal(raw, &c); err != nil {
		return nil, err
	}
	// TLS only: the token would be readable on a plain connection.
	u, err := ValidateURL(c.Broker, "wss")
	if err != nil {
		return nil, err
	}
	c.IATA = strings.ToUpper(strings.TrimSpace(c.IATA))
	if len(c.IATA) > maxRegionLen || !validTopicLevel(c.IATA) {
		return nil, fmt.Errorf("iata must be a region name of up to %d characters without # + / or control characters, for example YHZ", maxRegionLen)
	}
	c.TopicRoot = strings.TrimSpace(c.TopicRoot)
	if c.TopicRoot == "" {
		c.TopicRoot = defaultTopicRoot
	}
	if !validTopicRoot(c.TopicRoot) {
		return nil, fmt.Errorf("topic_root must be up to %d characters of non-empty levels separated by /, without # + or control characters", maxTopicRootLen)
	}
	if r == nil {
		return nil, errors.New("this server has no radio to sign with")
	}
	if c.Audience == "" {
		c.Audience = u.Hostname()
	}
	c.Events, c.Channels = []string{SelPacket}, nil // a feed carries packets and nothing else
	return &communitySink{
		cfg: c, u: u, radio: r, version: version, log: log,
		dialContext: p.Dialer().DialContext,
		tlsConfig:   &tls.Config{MinVersion: tls.VersionTLS12},
	}, nil
}

// validTopicLevel reports whether s is one level of a topic to publish to: not
// empty, with no wildcard, separator or control character.
func validTopicLevel(s string) bool {
	return s != "" && !strings.ContainsFunc(s, func(r rune) bool {
		return r == '#' || r == '+' || r == '/' || unicode.IsControl(r)
	})
}

func validTopicRoot(root string) bool {
	if len(root) > maxTopicRootLen {
		return false
	}
	for _, level := range strings.Split(root, "/") {
		if !validTopicLevel(level) {
			return false
		}
	}
	return true
}

func (s *communitySink) common() Common { return s.cfg.Common }
func (s *communitySink) host() string   { return s.u.Hostname() }

func (s *communitySink) topic(pubkey, leaf string) string {
	return s.cfg.TopicRoot + "/" + s.cfg.IATA + "/" + pubkey + "/" + leaf
}

var errRadioNotReady = errors.New("waiting for the radio to connect")

// token builds the broker password: header.claims in unpadded base64url,
// then the radio's signature over them in hex.
func (s *communitySink) token(ctx context.Context, self [32]byte, pubkey string, now time.Time) (string, error) {
	header, _ := json.Marshal(struct {
		Alg string `json:"alg"`
		Typ string `json:"typ"`
	}{"Ed25519", "JWT"})
	claims, _ := json.Marshal(struct {
		PublicKey string `json:"publicKey"`
		IAT       int64  `json:"iat"`
		Exp       int64  `json:"exp"`
		Aud       string `json:"aud"`
		Owner     string `json:"owner"`
		Client    string `json:"client"`
	}{pubkey, now.Unix(), now.Add(tokenLifetime).Unix(), s.cfg.Audience, pubkey, s.version})
	input := base64.RawURLEncoding.EncodeToString(header) + "." + base64.RawURLEncoding.EncodeToString(claims)
	sig, err := s.radio.Sign(ctx, []byte(input))
	if err != nil {
		return "", fmt.Errorf("radio could not sign the broker login: %w", err)
	}
	if !ed25519.Verify(self[:], []byte(input), sig) {
		return "", errors.New("the radio's signature does not match its public key")
	}
	return input + "." + hex.EncodeToString(sig), nil
}

func (s *communitySink) offline(pubkey, origin string) []byte {
	b, _ := json.Marshal(map[string]string{"status": "offline", "timestamp": feedTime(time.Now()), "origin": origin, "origin_id": pubkey})
	return b
}

// connect signs a token and logs in. will publishes "offline" if the
// connection drops.
func (s *communitySink) connect(ctx context.Context, will bool) (*communitySession, error) {
	st := s.radio.State()
	if st.State != radio.StateConnected || st.Self == nil {
		return nil, errRadioNotReady
	}
	sess := &communitySession{pubkey: strings.ToUpper(st.Self.PublicKeyHex), origin: st.Self.Name, lost: make(chan error, 1)}
	if sess.origin == "" {
		sess.origin = "MeshCore Device"
	}
	sctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	token, err := s.token(sctx, st.Self.PublicKey, sess.pubkey, time.Now())
	if err != nil {
		return nil, err
	}
	// No automatic reconnect: every connection needs a token that is still
	// valid, so run() makes new connections itself.
	opts := mqtt.NewClientOptions().AddBroker(s.u.String()).
		SetClientID("hoplight_" + deliveryID()[:12]).
		SetUsername("v1_" + sess.pubkey).SetPassword(token).
		SetProtocolVersion(4).SetCleanSession(true).
		SetAutoReconnect(false).SetConnectRetry(false).
		SetKeepAlive(time.Minute).SetConnectTimeout(15 * time.Second).SetWriteTimeout(10 * time.Second).
		SetCustomOpenConnectionFn(func(u *url.URL, _ mqtt.ClientOptions) (net.Conn, error) {
			return s.openWebSocket(ctx, u)
		}).
		SetConnectionLostHandler(func(_ mqtt.Client, err error) {
			select {
			case sess.lost <- err:
			default:
			}
		})
	if will {
		opts.SetBinaryWill(s.topic(sess.pubkey, "status"), s.offline(sess.pubkey, sess.origin), 0, true)
	}
	sess.client = mqtt.NewClient(opts)
	t := sess.client.Connect()
	if !t.WaitTimeout(20 * time.Second) {
		sess.client.Disconnect(0)
		return nil, errors.New("broker did not answer the login")
	}
	if err := t.Error(); err != nil {
		return nil, fmt.Errorf("connect to %s: %w", s.u.Host, err)
	}
	return sess, nil
}

// openWebSocket dials through the egress policy, which the MQTT library's own
// WebSocket dialer would bypass.
func (s *communitySink) openWebSocket(ctx context.Context, u *url.URL) (net.Conn, error) {
	d := websocket.Dialer{
		NetDialContext:   s.dialContext,
		TLSClientConfig:  s.tlsConfig,
		HandshakeTimeout: 15 * time.Second,
		Subprotocols:     []string{"mqtt"},
	}
	target := *u
	if target.Path == "" {
		target.Path = "/"
	}
	ws, resp, err := d.DialContext(ctx, target.String(), http.Header{})
	if resp != nil {
		_ = resp.Body.Close()
	}
	if err != nil {
		if resp != nil {
			return nil, fmt.Errorf("websocket handshake: %s", resp.Status)
		}
		return nil, err
	}
	return &wsConn{Conn: ws}, nil
}

// wsConn presents a WebSocket as the byte stream MQTT expects.
type wsConn struct {
	*websocket.Conn
	r   io.Reader
	wmu sync.Mutex
}

func (c *wsConn) Read(p []byte) (int, error) {
	for {
		if c.r == nil {
			_, r, err := c.NextReader()
			if err != nil {
				return 0, err
			}
			c.r = r
		}
		n, err := c.r.Read(p)
		if errors.Is(err, io.EOF) {
			c.r, err = nil, nil
			if n == 0 {
				continue
			}
		}
		return n, err
	}
}

func (c *wsConn) Write(p []byte) (int, error) {
	c.wmu.Lock()
	defer c.wmu.Unlock()
	if err := c.WriteMessage(websocket.BinaryMessage, p); err != nil {
		return 0, err
	}
	return len(p), nil
}

func (c *wsConn) SetDeadline(t time.Time) error {
	if err := c.SetReadDeadline(t); err != nil {
		return err
	}
	return c.SetWriteDeadline(t)
}

// start keeps the feed connected until close. report records the outcome of
// each connection attempt ("" = connected).
func (s *communitySink) start(report func(errMsg string)) {
	ctx, cancel := context.WithCancel(context.Background())
	s.cancel, s.done = cancel, make(chan struct{})
	go func() {
		defer close(s.done)
		s.run(ctx, report)
	}()
}

func (s *communitySink) set(sess *communitySession) {
	s.mu.Lock()
	s.session = sess
	s.mu.Unlock()
}

func (s *communitySink) current() *communitySession {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.session
}

func (s *communitySink) run(ctx context.Context, report func(string)) {
	backoff := retryMin
	for ctx.Err() == nil {
		sess, err := s.connect(ctx, true)
		wait := backoff
		switch {
		case ctx.Err() != nil:
			if sess != nil {
				sess.client.Disconnect(250)
			}
			return
		case errors.Is(err, errRadioNotReady):
			wait = retryMin
		case err != nil:
			report(err.Error())
			s.log.Warn("community feed not connected", "broker", s.u.Host, "retry_in", backoff, "err", err)
			backoff = min(backoff*2, retryMax)
		default:
			backoff = retryMin
			s.log.Info("community feed connected", "broker", s.u.Host, "iata", s.cfg.IATA)
			report("")
			s.set(sess)
			err = s.hold(ctx, sess)
			s.set(nil)
			if ctx.Err() != nil {
				return
			}
			if err == nil {
				continue // token renewal: reconnect at once
			}
			report("connection lost: " + err.Error())
			s.log.Warn("community feed connection lost", "broker", s.u.Host, "err", err)
			wait = retryMin
		}
		select {
		case <-ctx.Done():
			return
		case <-time.After(wait):
		}
	}
}

// hold publishes status until the connection drops (returns the error), the
// token needs renewing (nil) or ctx ends.
func (s *communitySink) hold(ctx context.Context, sess *communitySession) error {
	defer sess.client.Disconnect(250)
	s.publishStatus(sess)
	renew := time.NewTimer(tokenRenewAfter)
	defer renew.Stop()
	tick := time.NewTicker(statusEvery)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			s.set(nil)
			sess.client.Publish(s.topic(sess.pubkey, "status"), 0, true, s.offline(sess.pubkey, sess.origin)).WaitTimeout(2 * time.Second)
			return nil
		case err := <-sess.lost:
			return err
		case <-renew.C:
			return nil
		case <-tick.C:
			// A different radio needs a login under its own key.
			if st := s.radio.State(); st.Self != nil && !strings.EqualFold(st.Self.PublicKeyHex, sess.pubkey) {
				return nil
			}
			s.publishStatus(sess)
		}
	}
}

func (s *communitySink) publishStatus(sess *communitySession) {
	st := s.radio.State()
	msg := map[string]any{
		"status": "online", "timestamp": feedTime(time.Now()), "origin": sess.origin, "origin_id": sess.pubkey,
		"model": "unknown", "firmware_version": "unknown", "radio": "0,0,0,0", "client_version": s.version,
	}
	if d := st.Device; d != nil && d.Model != "" {
		msg["model"] = d.Model
		msg["firmware_version"] = d.FirmwareVersion
		if d.BuildDate != "" {
			msg["firmware_version"] = d.FirmwareVersion + " (Build: " + d.BuildDate + ")"
		}
	}
	if me := st.Self; me != nil {
		// MHz, kHz, spreading factor, coding rate.
		msg["radio"] = fmt.Sprintf("%s,%s,%d,%d", decimal(float64(me.FreqKHz)/1000), decimal(float64(me.BandwidthHz)/1000), me.SF, me.CR)
	}
	if stats := feedStats(s.radio.LastStats()); len(stats) > 0 {
		msg["stats"] = stats
	}
	body, _ := json.Marshal(msg)
	sess.client.Publish(s.topic(sess.pubkey, "status"), 0, true, body).WaitTimeout(10 * time.Second)
}

func decimal(f float64) string { return strconv.FormatFloat(f, 'f', -1, 64) }

// feedStats renames the radio's counters to the keys the format uses.
func feedStats(last map[string]any) map[string]any {
	out := map[string]any{}
	for _, v := range last {
		b, err := json.Marshal(v)
		if err != nil {
			continue
		}
		var m map[string]any
		if json.Unmarshal(b, &m) != nil {
			continue
		}
		for _, k := range []string{"battery_mv", "uptime_secs", "queue_len", "noise_floor", "last_rssi", "last_snr", "tx_air_secs", "rx_air_secs"} {
			if n, ok := m[k]; ok {
				out[k] = n
			}
		}
		if n, ok := m["err_flags"]; ok {
			out["errors"] = n
		}
	}
	return out
}

func feedTime(t time.Time) string { return t.UTC().Format("2006-01-02T15:04:05.000000Z") }

// feedPacket is one received packet in the community format. It returns nil
// for packets that cannot be parsed.
func feedPacket(raw []byte, snr *float64, rssi *int, at time.Time, origin, pubkey string) map[string]any {
	p, err := packet.Parse(raw)
	if err != nil {
		return nil
	}
	route := "F"
	switch p.Route {
	case packet.RouteDirect:
		route = "D"
	case packet.RouteTransportDirect:
		route = "T"
	}
	at = at.UTC()
	msg := map[string]any{
		"origin": origin, "origin_id": pubkey, "type": "PACKET", "direction": "rx",
		"timestamp": feedTime(at), "time": at.Format("15:04:05"), "date": at.Format("02/01/2006"),
		"len": strconv.Itoa(len(raw)), "packet_type": strconv.Itoa(p.Type), "route": route,
		"payload_len": strconv.Itoa(len(p.Payload)), "raw": strings.ToUpper(hex.EncodeToString(raw)),
		"SNR": "Unknown", "RSSI": "Unknown", "hash": p.Hash,
	}
	if snr != nil {
		msg["SNR"] = *snr
	}
	if rssi != nil {
		msg["RSSI"] = *rssi
	}
	if route == "D" {
		msg["path"] = strings.Join(p.PathHex(), ",")
	}
	return msg
}

func (s *communitySink) deliver(ctx context.Context, e *Envelope) error {
	if e.Event == "test" {
		// Log in and out again; nothing is published to the public feed.
		sess, err := s.connect(ctx, false)
		if err != nil {
			return err
		}
		sess.client.Disconnect(250)
		return nil
	}
	pe, ok := e.Data.(radio.PacketEvent)
	if !ok || pe.Packet == nil {
		return nil
	}
	sess := s.current()
	if sess == nil {
		return errDropped
	}
	msg := feedPacket(pe.Raw, pe.SNR, pe.RSSI, time.UnixMilli(pe.ReceivedAt), sess.origin, sess.pubkey)
	if msg == nil {
		return nil
	}
	body, err := json.Marshal(msg)
	if err != nil {
		return err
	}
	t := sess.client.Publish(s.topic(sess.pubkey, "packets"), 0, false, body)
	if !t.WaitTimeout(10 * time.Second) {
		return errors.New("publish timed out")
	}
	return t.Error()
}

func (s *communitySink) close() {
	if s.cancel != nil {
		s.cancel()
		<-s.done
	}
}
