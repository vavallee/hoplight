// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package auth

import (
	"net/netip"
	"strconv"
	"testing"
)

func TestLimiterDoesNotLockAUserOutEverywhere(t *testing.T) {
	l := newLoginLimiter()
	for i := 0; i < limiterPerPair; i++ {
		if !l.take("203.0.113.7", "Admin") {
			t.Fatalf("attempt %d refused", i+1)
		}
	}
	if l.take("203.0.113.7", "admin") {
		t.Fatal("same address and user allowed past the limit")
	}
	if !l.take("198.51.100.9", "admin") {
		t.Fatal("another address is locked out")
	}
}

func TestLimiterKeepsBlocksWhenFlooded(t *testing.T) {
	l := newLoginLimiter()
	for i := 0; i < limiterPerPair; i++ {
		l.take("203.0.113.7", "admin")
	}
	for i := 0; i < limiterMaxKeys; i++ {
		l.take("a"+strconv.Itoa(i), "u"+strconv.Itoa(i))
	}
	if len(l.failures) > limiterMaxKeys+3 {
		t.Fatalf("map grew to %d", len(l.failures))
	}
	if l.take("203.0.113.7", "admin") {
		t.Fatal("flooding cleared an active block")
	}
}

func TestLimiterAddr(t *testing.T) {
	a, b := limiterAddr(netip.MustParseAddr("2001:db8::1")), limiterAddr(netip.MustParseAddr("2001:db8::ffff:2"))
	if a != b {
		t.Fatalf("one /64 counted twice: %s, %s", a, b)
	}
	if got := limiterAddr(netip.MustParseAddr("203.0.113.7")); got != "203.0.113.7" {
		t.Fatal(got)
	}
}
