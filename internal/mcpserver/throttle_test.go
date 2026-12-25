// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package mcpserver

import (
	"strings"
	"testing"
	"time"
)

type fakeClock struct{ t time.Time }

func (c *fakeClock) now() time.Time          { return c.t }
func (c *fakeClock) advance(d time.Duration) { c.t = c.t.Add(d) }

func newFakeClock() *fakeClock {
	return &fakeClock{t: time.Date(2026, 6, 1, 12, 0, 0, 0, time.UTC)}
}

func TestThrottleFirstCallPasses(t *testing.T) {
	th := newThrottle(30*time.Second, newFakeClock().now)
	if _, err := th.acquire(); err != nil {
		t.Fatal(err)
	}
}

func TestThrottleRefusesInsideWindow(t *testing.T) {
	clk := newFakeClock()
	th := newThrottle(30*time.Second, clk.now)
	if _, err := th.acquire(); err != nil {
		t.Fatal(err)
	}
	clk.advance(18 * time.Second)
	_, err := th.acquire()
	if err == nil {
		t.Fatal("second call inside the window passed")
	}
	if !strings.Contains(err.Error(), "wait 12s") {
		t.Errorf("error does not say how long to wait: %v", err)
	}
}

func TestThrottleRoundsWaitUp(t *testing.T) {
	clk := newFakeClock()
	th := newThrottle(30*time.Second, clk.now)
	_, _ = th.acquire()
	clk.advance(29*time.Second + 500*time.Millisecond)
	if _, err := th.acquire(); err == nil || !strings.Contains(err.Error(), "wait 1s") {
		t.Errorf("err = %v, want wait 1s", err)
	}
}

func TestThrottlePassesAfterWindow(t *testing.T) {
	clk := newFakeClock()
	th := newThrottle(30*time.Second, clk.now)
	_, _ = th.acquire()
	clk.advance(30 * time.Second)
	if _, err := th.acquire(); err != nil {
		t.Fatal(err)
	}
}

func TestThrottleReleaseRestoresWindow(t *testing.T) {
	clk := newFakeClock()
	th := newThrottle(30*time.Second, clk.now)
	_, _ = th.acquire()
	clk.advance(40 * time.Second)
	release, err := th.acquire()
	if err != nil {
		t.Fatal(err)
	}
	release()
	clk.advance(time.Second)
	if _, err := th.acquire(); err != nil {
		t.Fatalf("released call still holds the window: %v", err)
	}
}
