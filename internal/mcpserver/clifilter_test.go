// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package mcpserver

import "testing"

func TestCheckCLIAllowsReadCommands(t *testing.T) {
	for _, cmd := range []string{"ver", "clock", "neighbors", "get radio", "get tx", "GET  Radio.RxGain", "stats-core", "stats-radio", "stats-packets", "board"} {
		if err := checkCLI(cmd, false); err != nil {
			t.Errorf("checkCLI(%q) = %v", cmd, err)
		}
	}
}

func TestCheckCLIRefusesSecretsEvenWithConfirm(t *testing.T) {
	for _, cmd := range []string{"password hunter2", "set guest.password x", "get guest.password", "Password", "get prv.key", "set private.key 00", "set secret abc"} {
		for _, confirm := range []bool{false, true} {
			if err := checkCLI(cmd, confirm); err == nil {
				t.Errorf("checkCLI(%q, confirm=%v) passed", cmd, confirm)
			}
		}
	}
}

func TestCheckCLINeedsConfirmForChanges(t *testing.T) {
	for _, cmd := range []string{"reboot", "erase", "factory reset", "start ota", "set tx 20", "advert", "clock sync"} {
		if err := checkCLI(cmd, false); err == nil {
			t.Errorf("checkCLI(%q) passed without confirm", cmd)
		}
		if err := checkCLI(cmd, true); err != nil {
			t.Errorf("checkCLI(%q, confirm) = %v", cmd, err)
		}
	}
}

func TestCheckCLIRefusesEmpty(t *testing.T) {
	if err := checkCLI("   ", true); err == nil {
		t.Error("empty command passed")
	}
}
