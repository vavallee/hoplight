// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package mcpserver

import (
	"fmt"
	"sync"
	"time"
)

// throttle enforces a minimum gap between transmit-causing tool calls for
// the whole process. A call inside the gap is refused at once with the time
// left; it never waits.
type throttle struct {
	gap time.Duration
	now func() time.Time

	mu   sync.Mutex
	last time.Time
}

func newThrottle(gap time.Duration, now func() time.Time) *throttle {
	return &throttle{gap: gap, now: now}
}

// acquire claims the transmit slot. The returned release undoes the claim;
// call it when the request is known not to have transmitted.
func (t *throttle) acquire() (release func(), err error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	now := t.now()
	if !t.last.IsZero() {
		if left := t.gap - now.Sub(t.last); left > 0 {
			return nil, fmt.Errorf("transmit throttle: wait %ds before the next transmitting tool call (HopLight MCP allows one every %s)",
				int((left+time.Second-1)/time.Second), t.gap)
		}
	}
	prev := t.last
	t.last = now
	return func() {
		t.mu.Lock()
		defer t.mu.Unlock()
		if t.last.Equal(now) {
			t.last = prev
		}
	}, nil
}
