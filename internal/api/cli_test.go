// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package api

import "testing"

func TestCredentialCommand(t *testing.T) {
	for _, c := range []string{"get wifi.pwd", "  get wifi.pwd", "ab|get wifi.pwd", "set wifi.pwd x", "set pin 123456", "ab|set pin 1", "get prv.key"} {
		if !credentialCommand.MatchString(c) {
			t.Errorf("%q not treated as a credential command", c)
		}
	}
	for _, c := range []string{"get wifi.ssid", "get radio", "set name pinewood", "ver"} {
		if credentialCommand.MatchString(c) {
			t.Errorf("%q treated as a credential command", c)
		}
	}
}
