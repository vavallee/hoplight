// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package mcpserver

import (
	"testing"
	"time"
)

func TestParseTime(t *testing.T) {
	now := time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)
	cases := []struct {
		in   string
		want time.Time
	}{
		{"2026-05-31T10:00:00Z", time.Date(2026, 5, 31, 10, 0, 0, 0, time.UTC)},
		{"2026-05-31T10:00:00-03:00", time.Date(2026, 5, 31, 13, 0, 0, 0, time.UTC)},
		{"-6h", now.Add(-6 * time.Hour)},
		{"6h", now.Add(-6 * time.Hour)},
		{"-7d", now.Add(-7 * 24 * time.Hour)},
		{"-2w", now.Add(-14 * 24 * time.Hour)},
		{"-90m", now.Add(-90 * time.Minute)},
		{"-1h30m", now.Add(-90 * time.Minute)},
		{"now", now},
	}
	for _, c := range cases {
		got, err := parseTime(c.in, now)
		if err != nil {
			t.Fatalf("parseTime(%q): %v", c.in, err)
		}
		if !got.Equal(c.want) {
			t.Errorf("parseTime(%q) = %v, want %v", c.in, got, c.want)
		}
	}
}

func TestParseTimeRejects(t *testing.T) {
	for _, in := range []string{"yesterday", "-d", "7x", "2026-13-01"} {
		if _, err := parseTime(in, time.Now()); err == nil {
			t.Errorf("parseTime(%q) accepted", in)
		}
	}
}

func TestFormatMillis(t *testing.T) {
	if got := formatMillis(1780315200000); got != "2026-06-01T12:00:00Z" {
		t.Errorf("formatMillis = %q", got)
	}
	if got := formatMillis(0); got != "" {
		t.Errorf("formatMillis(0) = %q, want empty", got)
	}
}
