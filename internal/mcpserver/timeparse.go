// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package mcpserver

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"
)

var dayWeek = regexp.MustCompile(`^(\d+)([dw])$`)

// parseTime reads an RFC 3339 time, "now", or a duration back from now:
// "-6h", "6h", "-7d", "-2w", "-1h30m". The sign is optional; a duration
// always points into the past.
func parseTime(s string, now time.Time) (time.Time, error) {
	s = strings.TrimSpace(s)
	if s == "now" {
		return now, nil
	}
	if t, err := time.Parse(time.RFC3339, s); err == nil {
		return t.UTC(), nil
	}
	d, err := parseAgo(strings.TrimPrefix(s, "-"))
	if err != nil {
		return time.Time{}, fmt.Errorf("time %q: use RFC 3339 (2026-01-02T15:04:05Z) or a relative time such as -6h or -7d", s)
	}
	return now.Add(-d), nil
}

func parseAgo(s string) (time.Duration, error) {
	if m := dayWeek.FindStringSubmatch(s); m != nil {
		n, err := strconv.Atoi(m[1])
		if err != nil {
			return 0, err
		}
		day := 24 * time.Hour
		if m[2] == "w" {
			day *= 7
		}
		return time.Duration(n) * day, nil
	}
	return time.ParseDuration(s)
}

// timeArg parses an optional time argument, falling back to def when empty.
func timeArg(s string, def, now time.Time) (time.Time, error) {
	if strings.TrimSpace(s) == "" {
		return def, nil
	}
	return parseTime(s, now)
}

// formatMillis renders Unix milliseconds as RFC 3339; zero is empty.
func formatMillis(ms int64) string {
	if ms == 0 {
		return ""
	}
	return time.UnixMilli(ms).UTC().Format(time.RFC3339)
}

// formatSecs renders Unix seconds as RFC 3339; zero is empty.
func formatSecs(s int64) string {
	if s == 0 {
		return ""
	}
	return time.Unix(s, 0).UTC().Format(time.RFC3339)
}
