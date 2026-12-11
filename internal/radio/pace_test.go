// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package radio

import (
	"context"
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
	_ = p.wait(ctx, time.Hour)
	if err := p.wait(ctx, time.Hour); err == nil {
		t.Fatal("an hour-long queue was accepted")
	}
}
