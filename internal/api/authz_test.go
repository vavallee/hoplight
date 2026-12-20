// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package api

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/vavallee/hoplight/internal/auth"
	"github.com/vavallee/hoplight/internal/config"
	"github.com/vavallee/hoplight/internal/diag"
	"github.com/vavallee/hoplight/internal/events"
	"github.com/vavallee/hoplight/internal/radio"
	"github.com/vavallee/hoplight/internal/secretbox"
	"github.com/vavallee/hoplight/internal/store"
)

type env struct {
	srv   *httptest.Server
	store *store.Store
	bus   *events.Bus
}

func newEnv(t *testing.T) env {
	t.Helper()
	box, err := secretbox.New(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(context.Background(), filepath.Join(t.TempDir(), "t.db"), box)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	cfg := &config.Config{Auth: config.AuthConfig{Mode: config.AuthLocal, SessionTTL: time.Hour, SessionIdleTTL: time.Hour},
		Map: config.MapConfig{TileURL: "https://tiles.example/{z}/{x}/{y}.png", Attribution: "Example tiles"}}
	ts := httptest.NewUnstartedServer(nil)
	cfg.BaseURL, _ = url.Parse("http://" + ts.Listener.Addr().String())
	bus := events.New()
	rs := radio.New(cfg.Radio, st, bus, log, nil)
	s := New(Deps{Config: cfg, Log: log, Store: st, Auth: auth.New(cfg, st, log), Bus: bus, Radio: rs,
		Diag: diag.New(rs, st, bus, log, time.Second)})
	ts.Config.Handler = s.Handler(http.NotFoundHandler(), nil)
	ts.Start()
	t.Cleanup(ts.Close)
	return env{srv: ts, store: st, bus: bus}
}

type session struct {
	c    *http.Client
	csrf string
	base string
}

func (e env) login(t *testing.T, name, role string) session {
	t.Helper()
	hash, err := auth.HashPassword("correct-horse-battery")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := e.store.UpsertLocalUser(context.Background(), name, hash, role); err != nil {
		t.Fatal(err)
	}
	jar, _ := cookiejar.New(nil)
	s := session{c: &http.Client{Jar: jar}, base: e.srv.URL}
	if code, body := s.do(t, "POST", "/api/v1/auth/login", `{"username":"`+name+`","password":"correct-horse-battery"}`, nil); code != 200 {
		t.Fatalf("login %s: %d %s", name, code, body)
	}
	_, body := s.do(t, "GET", "/api/v1/auth/me", "", nil)
	var me struct {
		CSRF string `json:"csrf_token"`
	}
	if err := json.Unmarshal([]byte(body), &me); err != nil || me.CSRF == "" {
		t.Fatalf("me: %v %s", err, body)
	}
	s.csrf = me.CSRF
	return s
}

func (s session) do(t *testing.T, method, path, body string, hdr map[string]string) (int, string) {
	t.Helper()
	req, err := http.NewRequest(method, s.base+path, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	if s.csrf != "" {
		req.Header.Set("X-CSRF-Token", s.csrf)
	}
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	resp, err := s.c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	return resp.StatusCode, string(b)
}

const key = "abababababababababababababababababababababababababababababababab"

func TestRolePermissions(t *testing.T) {
	e := newEnv(t)
	anon := session{c: &http.Client{}, base: e.srv.URL}
	viewer, operator, admin := e.login(t, "v", "viewer"), e.login(t, "o", "operator"), e.login(t, "a", "admin")

	// forbidden means exactly 403; allowed means the request got past
	// authorization (the radio is disabled, so it may fail afterwards).
	cases := []struct {
		method, path, body      string
		viewer, operator, admin bool
	}{
		{"GET", "/api/v1/contacts", "", true, true, true},
		{"POST", "/api/v1/messages/dm", `{"public_key":"` + key + `","text":"x"}`, false, true, true},
		{"POST", "/api/v1/diag/trace", `{"hops":["ab"]}`, false, true, true},
		{"POST", "/api/v1/contacts/" + key + "/login", `{}`, false, false, true},
		{"POST", "/api/v1/contacts/" + key + "/cli", `{"command":"ver"}`, false, false, true},
		{"PATCH", "/api/v1/radio/config", `{}`, false, false, true},
		{"PATCH", "/api/v1/radio/advanced", `{}`, false, false, true},
		{"GET", "/api/v1/radio/allowed-repeat-freq", "", true, true, true},
		{"GET", "/api/v1/contacts/" + key + "/advert-path", "", true, true, true},
		{"POST", "/api/v1/radio/private-key/export", "", false, false, true},
		{"GET", "/api/v1/channels?reveal=1", "", false, false, true},
		{"GET", "/api/v1/admin/audit", "", false, false, true},
		{"POST", "/api/v1/diag/link-test", `{"repeater":"` + key + `","login":true}`, false, false, true},
		{"POST", "/api/v1/diag/link-test", `{"repeater":"` + key + `","no_clock_sync":true}`, false, false, true},
		{"POST", "/api/v1/diag/link-test", `{"repeater":"` + key + `","skip_cli":true,"no_clock_sync":true}`, false, true, true},
	}
	for _, c := range cases {
		if code, _ := anon.do(t, c.method, c.path, c.body, nil); code != 401 {
			t.Errorf("anonymous %s %s: %d", c.method, c.path, code)
		}
		for _, u := range []struct {
			name    string
			s       session
			allowed bool
		}{{"viewer", viewer, c.viewer}, {"operator", operator, c.operator}, {"admin", admin, c.admin}} {
			code, body := u.s.do(t, c.method, c.path, c.body, nil)
			if got := code != 403 && code != 401; got != u.allowed {
				t.Errorf("%s %s %s %s: status %d %s", u.name, c.method, c.path, c.body, code, body)
			}
		}
	}
}

func TestCSRF(t *testing.T) {
	e := newEnv(t)
	admin := e.login(t, "a", "admin")
	noToken := admin
	noToken.csrf = ""
	if code, _ := noToken.do(t, "POST", "/api/v1/radio/reconnect", "", nil); code != 403 {
		t.Errorf("without CSRF token: %d", code)
	}
	if code, _ := admin.do(t, "POST", "/api/v1/radio/reconnect", "", map[string]string{"Origin": "https://evil.example"}); code != 403 {
		t.Errorf("foreign origin: %d", code)
	}
}

func TestAPITokenScopeAndDemotion(t *testing.T) {
	e := newEnv(t)
	admin := e.login(t, "a", "admin")
	code, body := admin.do(t, "POST", "/api/v1/tokens", `{"name":"ro","scopes":["read"],"expires_in_days":1}`, nil)
	if code >= 300 {
		t.Fatalf("create token: %d %s", code, body)
	}
	var tok struct {
		Token string `json:"token"`
	}
	if err := json.Unmarshal([]byte(body), &tok); err != nil || !strings.HasPrefix(tok.Token, "hl_") {
		t.Fatalf("token: %v %s", err, body)
	}
	bearer := session{c: &http.Client{}, base: e.srv.URL}
	h := map[string]string{"Authorization": "Bearer " + tok.Token}
	if code, _ := bearer.do(t, "GET", "/api/v1/contacts", "", h); code != 200 {
		t.Errorf("read scope: %d", code)
	}
	if code, _ := bearer.do(t, "PATCH", "/api/v1/radio/config", `{}`, h); code != 403 {
		t.Errorf("read-only token changed config: %d", code)
	}
	if code, _ := bearer.do(t, "POST", "/api/v1/tokens", `{"name":"x","scopes":["read"]}`, h); code != 403 {
		t.Errorf("token minted a token: %d", code)
	}
}

func TestRedactCommand(t *testing.T) {
	for in, want := range map[string]string{
		"password hunter2":           "password ********",
		"set guest.password hunter2": "set guest.password ********",
		"set prv.key 0011":           "set prv.key ********",
		"set wifi.pwd s3cret":        "set wifi.pwd ********",
		"get tx":                     "get tx",
		"set name Hill Repeater":     "set name Hill Repeater",
	} {
		if got := redactCommand(in); got != want {
			t.Errorf("%q -> %q, want %q", in, got, want)
		}
	}
}

func TestRadioAdvancedValidation(t *testing.T) {
	e := newEnv(t)
	admin := e.login(t, "a", "admin")
	for body, want := range map[string]int{
		`{}`:                         400, // nothing to change
		`{"rx_delay_base":-1}`:       400,
		`{"autoadd_config":255}`:     400,
		`{"unknown":1}`:              400,
		`{"airtime_factor":1}`:       503, // valid, but the radio is disabled
		`{"default_flood_scope":""}`: 503,
	} {
		if code, resp := admin.do(t, "PATCH", "/api/v1/radio/advanced", body, nil); code != want {
			t.Errorf("PATCH %s: %d %s, want %d", body, code, resp, want)
		}
	}
	for _, path := range []string{"/api/v1/radio/allowed-repeat-freq", "/api/v1/contacts/" + key + "/advert-path"} {
		if code, resp := admin.do(t, "GET", path, "", nil); code != 503 {
			t.Errorf("GET %s: %d %s, want 503", path, code, resp)
		}
	}
	if code, resp := admin.do(t, "GET", "/api/v1/contacts/zz/advert-path", "", nil); code != 400 {
		t.Errorf("malformed key: %d %s, want 400", code, resp)
	}
}
