// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package radio

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestPacer(t *testing.T) {
	var p pacer
	ctx := context.Background()
	start := time.Now()
	for range 3 {
		if err := p.wait(ctx, 50*time.Millisecond); err != nil {
			t.Fatal(err)
		}
	}
	if d := time.Since(start); d < 100*time.Millisecond {
		t.Fatalf("three transmissions in %v", d)
	}
}

func TestPacerQueue(t *testing.T) {
	var p pacer
	ctx := context.Background()
	if err := p.wait(ctx, time.Hour); err != nil {
		t.Fatal(err)
	}
	if err := p.wait(ctx, time.Hour); err == nil {
		t.Fatal("an hour-long queue was accepted")
	}
	short, cancel := context.WithTimeout(Patient(ctx), 20*time.Millisecond)
	defer cancel()
	if err := p.wait(short, time.Hour); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("patient caller: %v", err)
	}
}

func TestPacerCancelledRequestsTakeNoSlot(t *testing.T) {
	var p pacer
	ctx := context.Background()
	if err := p.wait(ctx, 100*time.Millisecond); err != nil {
		t.Fatal(err)
	}
	gone, cancel := context.WithCancel(ctx)
	cancel()
	for range 50 {
		_ = p.wait(gone, 100*time.Millisecond)
	}
	start := time.Now()
	if err := p.wait(ctx, 100*time.Millisecond); err != nil || time.Since(start) > time.Second {
		t.Fatalf("after cancelled requests: %v in %v", err, time.Since(start))
	}
}

func TestPacerUserRate(t *testing.T) {
	var p pacer
	now := time.Now()
	for range userTxPerMinute {
		if err := p.admit(1, now); err != nil {
			t.Fatal(err)
		}
	}
	if p.admit(1, now) == nil || p.admit(2, now) != nil {
		t.Fatal("the rate is not per user")
	}
	if err := p.admit(1, now.Add(time.Minute)); err != nil {
		t.Fatal(err)
	}
}
