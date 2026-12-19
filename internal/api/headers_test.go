// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/vavallee/hoplight/internal/config"
)

func cspFor(t *testing.T, tileURL string) string {
	t.Helper()
	h := securityHeaders(config.MapConfig{TileURL: tileURL})(http.NotFoundHandler())
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest("GET", "/", nil))
	return rec.Header().Get("Content-Security-Policy")
}

func TestCSPAdmitsOnlyTheDefaultTileHost(t *testing.T) {
	csp := cspFor(t, "https://tile.openstreetmap.org/{z}/{x}/{y}.png")
	for _, want := range []string{
		"img-src 'self' data: blob: https://tile.openstreetmap.org;",
		"connect-src 'self' https://tile.openstreetmap.org;",
	} {
		if !strings.Contains(csp, want) {
			t.Errorf("CSP lacks %q: %s", want, csp)
		}
	}
}

func TestCSPFollowsTheConfiguredTileHost(t *testing.T) {
	csp := cspFor(t, "http://tiles.lan:8080/{z}/{x}/{y}.png")
	if !strings.Contains(csp, "img-src 'self' data: blob: http://tiles.lan:8080;") || !strings.Contains(csp, "connect-src 'self' http://tiles.lan:8080;") {
		t.Errorf("CSP does not name the tile host: %s", csp)
	}
	if strings.Contains(csp, "openstreetmap") {
		t.Errorf("CSP still names OpenStreetMap: %s", csp)
	}
}

func TestMeCarriesTheMapSettings(t *testing.T) {
	e := newEnv(t)
	s := e.login(t, "viewer", "viewer")
	_, body := s.do(t, "GET", "/api/v1/auth/me", "", nil)
	var me struct {
		Map struct {
			TileURL     string `json:"tile_url"`
			Attribution string `json:"attribution"`
		} `json:"map"`
	}
	if err := json.Unmarshal([]byte(body), &me); err != nil {
		t.Fatal(err)
	}
	if me.Map.TileURL != "https://tiles.example/{z}/{x}/{y}.png" || me.Map.Attribution != "Example tiles" {
		t.Errorf("map = %+v", me.Map)
	}
}
