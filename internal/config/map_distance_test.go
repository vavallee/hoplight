// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package config

import (
	"strings"
	"testing"
)

// load runs Load with a minimal valid environment plus the given overrides.
func load(t *testing.T, env map[string]string) (*Config, error) {
	t.Helper()
	t.Setenv("HOPLIGHT_RADIO_TRANSPORT", "sim")
	for k, v := range env {
		t.Setenv("HOPLIGHT_"+k, v)
	}
	return Load()
}

func TestMapDefaultsToOpenStreetMap(t *testing.T) {
	c, err := load(t, nil)
	if err != nil {
		t.Fatal(err)
	}
	if c.Map.TileURL != "https://tile.openstreetmap.org/{z}/{x}/{y}.png" {
		t.Errorf("tile URL = %q", c.Map.TileURL)
	}
	if !strings.Contains(c.Map.Attribution, "OpenStreetMap") {
		t.Errorf("attribution = %q", c.Map.Attribution)
	}
	if got := c.Map.TileOrigin(); got != "https://tile.openstreetmap.org" {
		t.Errorf("origin = %q", got)
	}
}

func TestMapCustomTileURL(t *testing.T) {
	c, err := load(t, map[string]string{
		"MAP_TILE_URL":    "http://tiles.lan:8080/styles/basic/{z}/{x}/{y}.png",
		"MAP_ATTRIBUTION": "Local tiles",
	})
	if err != nil {
		t.Fatal(err)
	}
	if got := c.Map.TileOrigin(); got != "http://tiles.lan:8080" {
		t.Errorf("origin = %q", got)
	}
	if c.Map.Attribution != "Local tiles" {
		t.Errorf("attribution = %q", c.Map.Attribution)
	}
}

func TestMapTileURLValidation(t *testing.T) {
	for _, bad := range []string{
		"ftp://tiles.example/{z}/{x}/{y}.png",
		"tiles.example/{z}/{x}/{y}.png",
		"https://tiles.example/{x}/{y}.png",
		"https://tiles.example/{z}/{y}.png",
		"https://tiles.example/{z}/{x}.png",
		"https:///{z}/{x}/{y}.png",
	} {
		if _, err := load(t, map[string]string{"MAP_TILE_URL": bad}); err == nil || !strings.Contains(err.Error(), "HOPLIGHT_MAP_TILE_URL") {
			t.Errorf("%q: err = %v", bad, err)
		}
	}
}

// The tile host goes into the Content-Security-Policy, so anything that is not
// one plain host (and optional port) must be refused at startup.
func TestMapTileURLRejectsHostsThatWouldWidenTheCSP(t *testing.T) {
	for _, bad := range []string{
		"https://*.example.com/{z}/{x}/{y}.png",
		"https://tiles.example;img-src/{z}/{x}/{y}.png",
		"https://tiles.example,other.example/{z}/{x}/{y}.png",
		"https://tiles.example other.example/{z}/{x}/{y}.png",
		"https://user:secret@tiles.example/{z}/{x}/{y}.png",
		"https://tiles.example:port/{z}/{x}/{y}.png",
		"https://-tiles.example/{z}/{x}/{y}.png",
		"https://'self'/{z}/{x}/{y}.png",
	} {
		if _, err := load(t, map[string]string{"MAP_TILE_URL": bad}); err == nil || !strings.Contains(err.Error(), "HOPLIGHT_MAP_TILE_URL") {
			t.Errorf("%q: err = %v", bad, err)
		}
	}
}

func TestMapTileURLExplainsSubdomainPlaceholders(t *testing.T) {
	for _, bad := range []string{
		"https://{s}.tile.example/{z}/{x}/{y}.png",
		"https://{a-c}.tile.example/{z}/{x}/{y}.png",
	} {
		_, err := load(t, map[string]string{"MAP_TILE_URL": bad})
		if err == nil || !strings.Contains(err.Error(), "placeholder") || !strings.Contains(err.Error(), "host") {
			t.Errorf("%q: err = %v, want an explanation that the host cannot hold a placeholder", bad, err)
		}
	}
}

func TestMapTileURLAcceptsPlainHosts(t *testing.T) {
	for raw, origin := range map[string]string{
		"https://tiles.example.org/{z}/{x}/{y}.png":          "https://tiles.example.org",
		"http://tiles.lan:8080/styles/basic/{z}/{x}/{y}.png": "http://tiles.lan:8080",
		"http://10.0.0.5:8080/{z}/{x}/{y}.png":               "http://10.0.0.5:8080",
		"http://[::1]:8080/{z}/{x}/{y}.png":                  "http://[::1]:8080",
		"https://tile-server.example/{z}/{x}/{y}.png?key=k":  "https://tile-server.example",
	} {
		c, err := load(t, map[string]string{"MAP_TILE_URL": raw})
		if err != nil {
			t.Errorf("%q: %v", raw, err)
			continue
		}
		if got := c.Map.TileOrigin(); got != origin {
			t.Errorf("%q: origin = %q, want %q", raw, got, origin)
		}
	}
}

func TestDistanceLimits(t *testing.T) {
	c, err := load(t, nil)
	if err != nil {
		t.Fatal(err)
	}
	if c.Radio.MaxHopKM != 200 || c.MaxCoverageKM != 1000 {
		t.Errorf("defaults = %v, %v", c.Radio.MaxHopKM, c.MaxCoverageKM)
	}
	c, err = load(t, map[string]string{"MAX_HOP_KM": "350.5", "MAX_COVERAGE_KM": "2500"})
	if err != nil {
		t.Fatal(err)
	}
	if c.Radio.MaxHopKM != 350.5 || c.MaxCoverageKM != 2500 {
		t.Errorf("custom = %v, %v", c.Radio.MaxHopKM, c.MaxCoverageKM)
	}
}

func TestDistanceLimitsRejectBadValues(t *testing.T) {
	for _, name := range []string{"MAX_HOP_KM", "MAX_COVERAGE_KM"} {
		for _, bad := range []string{"0", "-5", "far", "NaN", "Inf"} {
			if _, err := load(t, map[string]string{name: bad}); err == nil || !strings.Contains(err.Error(), "HOPLIGHT_"+name) {
				t.Errorf("%s=%q: err = %v", name, bad, err)
			}
		}
	}
}
