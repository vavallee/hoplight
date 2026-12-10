// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package fanout

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strconv"
	"testing"
	"time"
)

func TestPolicyPermitted(t *testing.T) {
	p := Policy{}
	for ip, want := range map[string]bool{
		"8.8.8.8": true, "1.1.1.1": true, "2606:4700::1111": true,
		"127.0.0.1": false, "10.1.2.3": false, "192.168.1.50": false, "172.20.0.1": false,
		"169.254.169.254": false, "100.64.0.1": false, "::1": false, "fe80::1": false, "fd00::1": false,
		"::ffff:127.0.0.1": false, "0.0.0.0": false,
	} {
		if got := p.Permitted(netip.MustParseAddr(ip)); got != want {
			t.Errorf("%s: got %v want %v", ip, got, want)
		}
	}
	p = Policy{Allow: []netip.Prefix{netip.MustParsePrefix("192.168.0.0/16"), netip.MustParsePrefix("127.0.0.0/8"), netip.MustParsePrefix("169.254.0.0/16")}}
	if !p.Permitted(netip.MustParseAddr("192.168.1.50")) {
		t.Error("allowlisted private address refused")
	}
	if p.Permitted(netip.MustParseAddr("127.0.0.1")) || p.Permitted(netip.MustParseAddr("169.254.169.254")) {
		t.Error("loopback/metadata must never be allowlisted")
	}
}

func TestWebhookBlockedByPolicy(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(204) }))
	defer srv.Close()
	cfg, _ := json.Marshal(WebhookConfig{Common: Common{Events: []string{SelDM}}, URL: srv.URL})
	w, err := newWebhook(cfg, Policy{})
	if err != nil {
		t.Fatal(err)
	}
	err = w.deliver(context.Background(), &Envelope{Event: SelDM})
	if !errors.Is(err, ErrBlockedDestination) {
		t.Fatalf("want blocked destination, got %v", err)
	}
}

func TestWebhookSignature(t *testing.T) {
	var gotSig, gotTS string
	var body []byte
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotSig, gotTS = r.Header.Get("X-HopLight-Signature"), r.Header.Get("X-HopLight-Timestamp")
		body, _ = io.ReadAll(r.Body)
		w.WriteHeader(204)
	}))
	defer srv.Close()
	cfg, _ := json.Marshal(WebhookConfig{Common: Common{Events: []string{SelDM}}, URL: srv.URL, Secret: "s3cret"})
	// Loopback can't be allowlisted, so exercise the sink with a plain client.
	w, err := newWebhook(cfg, Policy{})
	if err != nil {
		t.Fatal(err)
	}
	w.client = srv.Client()
	if err := w.deliver(context.Background(), &Envelope{Event: SelDM, TS: time.Unix(0, 0).UTC(), Text: "hi"}); err != nil {
		t.Fatal(err)
	}
	ts, _ := strconv.ParseInt(gotTS, 10, 64)
	if want := Sign("s3cret", ts, body); gotSig != want {
		t.Fatalf("signature %q, want %q", gotSig, want)
	}
}

func TestWebhookNoRetryOn4xx(t *testing.T) {
	n := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { n++; w.WriteHeader(400) }))
	defer srv.Close()
	cfg, _ := json.Marshal(WebhookConfig{Common: Common{Events: []string{SelDM}}, URL: srv.URL})
	w, _ := newWebhook(cfg, Policy{})
	w.client = srv.Client()
	if err := w.deliver(context.Background(), &Envelope{Event: SelDM}); err == nil || n != 1 {
		t.Fatalf("err=%v attempts=%d", err, n)
	}
}

func TestCommonWants(t *testing.T) {
	c := Common{Events: []string{SelChannel}}
	if !c.wants(&Envelope{Event: SelChannel, channel: "3"}, false) || c.wants(&Envelope{Event: SelChannel, channel: "3"}, true) {
		t.Error("unfiltered channel subscription must follow mute state")
	}
	c.Channels = []string{"3"}
	if !c.wants(&Envelope{Event: SelChannel, channel: "3"}, true) || c.wants(&Envelope{Event: SelChannel, channel: "4"}, false) {
		t.Error("explicit channel list must override mute and exclude others")
	}
	if c.wants(&Envelope{Event: SelDM}, false) {
		t.Error("unsubscribed event delivered")
	}
}

func TestValidateURL(t *testing.T) {
	if _, err := ValidateURL("ftp://x", "https", "http"); err == nil {
		t.Error("ftp accepted")
	}
	if _, err := ValidateURL("https://user:pw@x/", "https"); err == nil {
		t.Error("credentials in https URL accepted")
	}
	if _, err := ValidateURL("https://hooks.example.com/x", "https"); err != nil {
		t.Error(err)
	}
}
