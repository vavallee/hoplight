// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package fanout

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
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
	"time"

	mqtt "github.com/eclipse/paho.mqtt.golang"
)

func strictUnmarshal(b []byte, v any) error {
	dec := json.NewDecoder(bytes.NewReader(b))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		return fmt.Errorf("invalid config: %w", err)
	}
	return nil
}

// --- webhook -----------------------------------------------------------------

// WebhookConfig posts the JSON envelope to URL. With Secret set, requests
// carry X-HopLight-Signature: sha256=<hex HMAC-SHA256 of "<timestamp>.<body>">
// and X-HopLight-Timestamp, so receivers can verify origin and reject replays.
type WebhookConfig struct {
	Common
	URL    string `json:"url"`
	Secret string `json:"secret,omitempty"`
}

type webhook struct {
	cfg    WebhookConfig
	u      *url.URL
	client *http.Client
}

func newWebhook(raw json.RawMessage, p Policy) (*webhook, error) {
	var c WebhookConfig
	if err := strictUnmarshal(raw, &c); err != nil {
		return nil, err
	}
	u, err := ValidateURL(c.URL, "https", "http")
	if err != nil {
		return nil, err
	}
	return &webhook{cfg: c, u: u, client: p.HTTPClient(15 * time.Second)}, nil
}

func (w *webhook) common() Common { return w.cfg.Common }
func (w *webhook) host() string   { return w.u.Hostname() }
func (w *webhook) close()         { w.client.CloseIdleConnections() }

func deliveryID() string {
	var b [12]byte
	_, _ = rand.Read(b[:])
	return hex.EncodeToString(b[:])
}

// Sign computes the webhook signature header value.
func Sign(secret string, ts int64, body []byte) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(strconv.FormatInt(ts, 10)))
	mac.Write([]byte("."))
	mac.Write(body)
	return "sha256=" + hex.EncodeToString(mac.Sum(nil))
}

func (w *webhook) deliver(ctx context.Context, e *Envelope) error {
	body, err := json.Marshal(e)
	if err != nil {
		return err
	}
	id := deliveryID()
	var last error
	for attempt, backoff := 0, time.Second; attempt < 3; attempt, backoff = attempt+1, backoff*4 {
		if attempt > 0 {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(backoff):
			}
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, w.u.String(), bytes.NewReader(body))
		if err != nil {
			return err
		}
		ts := time.Now().Unix()
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("User-Agent", "HopLight-Webhook/1")
		req.Header.Set("X-HopLight-Event", e.Event)
		req.Header.Set("X-HopLight-Delivery", id)
		req.Header.Set("X-HopLight-Timestamp", strconv.FormatInt(ts, 10))
		if w.cfg.Secret != "" {
			req.Header.Set("X-HopLight-Signature", Sign(w.cfg.Secret, ts, body))
		}
		resp, err := w.client.Do(req)
		if err != nil {
			last = err
			if errors.Is(err, ErrBlockedDestination) {
				return err
			}
			continue
		}
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 64<<10))
		resp.Body.Close()
		if resp.StatusCode < 300 {
			return nil
		}
		last = fmt.Errorf("webhook returned %s", resp.Status)
		if resp.StatusCode < 500 && resp.StatusCode != http.StatusTooManyRequests {
			return last // client errors are not retried
		}
	}
	return last
}

// --- apprise -------------------------------------------------------------------

// AppriseConfig posts notifications to an Apprise API server endpoint, e.g.
// http://apprise:8000/notify/<config-key> (stateful) or /notify with URLs.
type AppriseConfig struct {
	Common
	URL  string   `json:"url"`
	URLs []string `json:"urls,omitempty"` // stateless mode: apprise:// target URLs
	Tag  string   `json:"tag,omitempty"`
}

type apprise struct {
	cfg    AppriseConfig
	u      *url.URL
	client *http.Client
}

func newApprise(raw json.RawMessage, p Policy) (*apprise, error) {
	var c AppriseConfig
	if err := strictUnmarshal(raw, &c); err != nil {
		return nil, err
	}
	u, err := ValidateURL(c.URL, "https", "http")
	if err != nil {
		return nil, err
	}
	return &apprise{cfg: c, u: u, client: p.HTTPClient(20 * time.Second)}, nil
}

func (a *apprise) common() Common { return a.cfg.Common }
func (a *apprise) host() string   { return a.u.Hostname() }
func (a *apprise) close()         { a.client.CloseIdleConnections() }

func (a *apprise) deliver(ctx context.Context, e *Envelope) error {
	if e.Text == "" {
		return nil // nothing human-readable (e.g. raw packets)
	}
	payload := map[string]any{"title": "HopLight", "body": e.Text, "type": "info"}
	if e.Event == SelRadioStatus && !strings.HasSuffix(e.Text, "connected") {
		payload["type"] = "warning"
	}
	if len(a.cfg.URLs) > 0 {
		payload["urls"] = strings.Join(a.cfg.URLs, ",")
	}
	if a.cfg.Tag != "" {
		payload["tag"] = a.cfg.Tag
	}
	body, _ := json.Marshal(payload)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, a.u.String(), bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := a.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 64<<10))
	if resp.StatusCode >= 300 {
		return fmt.Errorf("apprise returned %s", resp.Status)
	}
	return nil
}

// --- MQTT ----------------------------------------------------------------------

// MQTTConfig publishes envelopes as JSON to <topic_prefix>/<event path>,
// e.g. hoplight/message/dm. Radio status is also published retained to
// <topic_prefix>/status.
type MQTTConfig struct {
	Common
	Broker      string `json:"broker"` // tcp://host:1883 or ssl://host:8883
	Username    string `json:"username,omitempty"`
	Password    string `json:"password,omitempty"`
	ClientID    string `json:"client_id,omitempty"`
	TopicPrefix string `json:"topic_prefix,omitempty"`
	QoS         byte   `json:"qos,omitempty"`
	Insecure    bool   `json:"insecure_skip_verify,omitempty"`
}

type mqttSink struct {
	cfg    MQTTConfig
	u      *url.URL
	client mqtt.Client
	log    *slog.Logger
}

func newMQTT(raw json.RawMessage, p Policy, log *slog.Logger) (*mqttSink, error) {
	var c MQTTConfig
	if err := strictUnmarshal(raw, &c); err != nil {
		return nil, err
	}
	// No ws/wss: the MQTT library dials WebSockets without the given
	// net.Dialer, which would bypass the egress policy.
	u, err := ValidateURL(c.Broker, "tcp", "ssl", "tls", "mqtt", "mqtts")
	if err != nil {
		return nil, err
	}
	if c.QoS > 2 {
		return nil, errors.New("qos must be 0, 1 or 2")
	}
	if c.TopicPrefix == "" {
		c.TopicPrefix = "hoplight"
	}
	if strings.ContainsAny(c.TopicPrefix, "#+") {
		return nil, errors.New("topic_prefix must not contain wildcards")
	}
	if c.ClientID == "" {
		c.ClientID = "hoplight-" + deliveryID()[:8]
	}
	broker := *u
	switch broker.Scheme {
	case "mqtt":
		broker.Scheme = "tcp"
	case "mqtts":
		broker.Scheme = "ssl"
	}
	opts := mqtt.NewClientOptions().AddBroker(broker.String()).SetClientID(c.ClientID).
		SetUsername(c.Username).SetPassword(c.Password).SetAutoReconnect(true).SetConnectRetry(true).
		SetConnectRetryInterval(10*time.Second).SetMaxReconnectInterval(2*time.Minute).
		SetWriteTimeout(10*time.Second).SetDialer(p.Dialer()).
		SetWill(c.TopicPrefix+"/online", "false", 1, true).
		SetTLSConfig(&tls.Config{MinVersion: tls.VersionTLS12, InsecureSkipVerify: c.Insecure}) //nolint:gosec // opt-in for self-signed brokers
	s := &mqttSink{cfg: c, u: u, log: log}
	opts.SetOnConnectHandler(func(cl mqtt.Client) {
		cl.Publish(c.TopicPrefix+"/online", 1, true, "true")
	})
	s.client = mqtt.NewClient(opts)
	s.client.Connect() // async with retry; deliver waits for connection
	return s, nil
}

func (s *mqttSink) common() Common { return s.cfg.Common }
func (s *mqttSink) host() string {
	h, _, err := net.SplitHostPort(s.u.Host)
	if err != nil {
		return s.u.Hostname()
	}
	return h
}

func (s *mqttSink) close() {
	if s.client.IsConnected() {
		s.client.Publish(s.cfg.TopicPrefix+"/online", 1, true, "false").WaitTimeout(2 * time.Second)
	}
	s.client.Disconnect(500)
}

func (s *mqttSink) deliver(ctx context.Context, e *Envelope) error {
	deadline := time.Now().Add(15 * time.Second)
	for !s.client.IsConnectionOpen() {
		if time.Now().After(deadline) {
			return errors.New("mqtt broker not connected")
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(250 * time.Millisecond):
		}
	}
	body, err := json.Marshal(e)
	if err != nil {
		return err
	}
	topic := s.cfg.TopicPrefix + "/" + strings.ReplaceAll(e.Event, ".", "/")
	retain := false
	if e.Event == SelRadioStatus {
		topic, retain = s.cfg.TopicPrefix+"/status", true
	}
	t := s.client.Publish(topic, s.cfg.QoS, retain, body)
	if !t.WaitTimeout(10 * time.Second) {
		return errors.New("mqtt publish timed out")
	}
	return t.Error()
}
