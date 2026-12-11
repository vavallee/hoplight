// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package auth

import "testing"

func TestSafeReturn(t *testing.T) {
	for in, want := range map[string]string{
		"/nodes?type=2":        "/nodes?type=2",
		"":                     "/",
		"nodes":                "/",
		"//evil.example":       "/",
		"/\\evil.example":      "/",
		"/\t/evil.example":     "/",
		"/\n/evil.example":     "/",
		"/a\\..\\b":            "/",
		"https://evil.example": "/",
	} {
		if got := safeReturn(in); got != want {
			t.Errorf("safeReturn(%q) = %q, want %q", in, got, want)
		}
	}
}
