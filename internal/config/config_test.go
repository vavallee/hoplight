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
