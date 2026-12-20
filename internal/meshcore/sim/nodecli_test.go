// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package sim

import (
	"strings"
	"testing"
)

// cliNode returns the scenario's remote repeater (clock 90 minutes slow).
func cliNode(t *testing.T) (*harness, *node) {
	t.Helper()
	h, _ := scenarioHarness(t)
	s := h.scenario(t)
	h.r.mu.Lock()
	defer h.r.mu.Unlock()
	nd := h.r.w.byPubAll(s.Remote.PublicKey)
	if nd == nil {
		t.Fatal("no remote node")
	}
	return h, nd
}

func (h *harness) nodeCmd(nd *node, cmd string) string {
	h.r.mu.Lock()
	defer h.r.mu.Unlock()
	return h.r.nodeCLI(nd, cmd)
}

// Reply formats are those of CommonCLI.cpp and CommonRadioPrefs.cpp at repeater-v1.19.0.
func TestNodeCLIGetReplies(t *testing.T) {
	h, nd := cliNode(t)
	for _, c := range []struct{ cmd, prefix string }{
		{"get radio", "> "},
		{"get tx", "> "},
		{"get name", "> "},
		{"get advert.interval", "> "},
		{"get flood.advert.interval", "> "},
		{"get flood.max", "> "},
		{"get repeat", "> "},
		{"get agc.reset.interval", "> "},
		{"get path.hash.mode", "> "},
		{"get rxdelay", "> "},
		{"get txdelay", "> "},
		{"get direct.txdelay", "> "},
		{"get af", "> "},
	} {
		if got := h.nodeCmd(nd, c.cmd); !strings.HasPrefix(got, c.prefix) || len(got) < 3 {
			t.Errorf("%s: %q", c.cmd, got)
		}
	}
	if got := strings.Split(strings.TrimPrefix(h.nodeCmd(nd, "get radio"), "> "), ","); len(got) != 4 {
		t.Errorf("get radio has %d fields: %v", len(got), got)
	}
	if got := h.nodeCmd(nd, "get nonsense"); !strings.HasPrefix(got, "??: ") {
		t.Errorf("unknown get: %q", got)
	}
}

func TestNodeCLISetPersistsAndValidates(t *testing.T) {
	h, nd := cliNode(t)
	for _, c := range []struct{ set, get, want string }{
		{"set tx 17", "get tx", "> 17"},
		{"set flood.max 12", "get flood.max", "> 12"},
		{"set advert.interval 120", "get advert.interval", "> 120"},
		{"set flood.advert.interval 24", "get flood.advert.interval", "> 24"},
		{"set repeat off", "get repeat", "> off"},
		{"set path.hash.mode 1", "get path.hash.mode", "> 1"},
		{"set name Maple Test", "get name", "> Maple Test"},
	} {
		if got := h.nodeCmd(nd, c.set); !strings.HasPrefix(got, "OK") {
			t.Errorf("%s: %q", c.set, got)
		}
		if got := h.nodeCmd(nd, c.get); got != c.want {
			t.Errorf("%s: %q, want %q", c.get, got, c.want)
		}
	}
	if got := h.nodeCmd(nd, "set repeat on"); got != "OK - repeat is now ON" {
		t.Errorf("set repeat on: %q", got)
	}
	for _, c := range []struct{ cmd, want string }{
		{"set flood.max 65", "Error, max 64"},
		{"set flood.advert.interval 2", "Error: interval range is 3-168 hours"},
		{"set advert.interval 30", "Error: interval range is 60-240 minutes"},
		{"set rxdelay 21", "Error, must be 0-20"},
		{"set txdelay 3", "Error, must be 0-2"},
		{"set direct.txdelay 3", "Error, must be 0-2"},
		{"set af 10", "ERROR: af must be 0-9"},
		{"set path.hash.mode 3", "Error, must be 0,1, or 2"},
		{"set name bad:name", "Error, bad chars"},
		{"set radio 1,2,3", "Error, invalid radio params"},
		{"set radio 915.5,250,9,5", "OK - reboot to apply"},
	} {
		if got := h.nodeCmd(nd, c.cmd); got != c.want {
			t.Errorf("%s: %q, want %q", c.cmd, got, c.want)
		}
	}
	if got := h.nodeCmd(nd, "get radio"); got != "> 915.5,250,9,5" {
		t.Errorf("get radio after set: %q", got)
	}
	// A rejected set leaves the value alone.
	if got := h.nodeCmd(nd, "get flood.max"); got != "> 12" {
		t.Errorf("flood.max after a rejected set: %q", got)
	}
}

func TestNodeCLIClockSync(t *testing.T) {
	h, nd := cliNode(t)
	if nd.skew >= 0 {
		t.Fatalf("scenario remote clock should be behind, skew %d", nd.skew)
	}
	if got := h.nodeCmd(nd, "clock sync"); !strings.HasPrefix(got, "OK - clock set: ") {
		t.Fatalf("clock sync: %q", got)
	}
	if nd.skew < 0 || nd.skew > 2 {
		t.Errorf("skew after sync %d", nd.skew)
	}
	// A clock that is ahead cannot be set back.
	nd.skew = 600
	if got := h.nodeCmd(nd, "clock sync"); got != "ERR: clock cannot go backwards" {
		t.Errorf("clock sync ahead: %q", got)
	}
}

func TestNodeCLIRegions(t *testing.T) {
	h, nd := cliNode(t)
	if got := h.nodeCmd(nd, "region list allowed"); got == "" || strings.HasPrefix(got, "Err") {
		t.Errorf("region list allowed: %q", got)
	}
	if got := h.nodeCmd(nd, "region list denied"); got != "-none-" {
		t.Errorf("region list denied: %q", got)
	}
	if got := h.nodeCmd(nd, "region list x"); got != "Err - use 'allowed' or 'denied'" {
		t.Errorf("region list x: %q", got)
	}
}
