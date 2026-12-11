// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package radio

import (
	"context"
	"sync"
	"time"
)

// maxTxQueue is the longest a request waits for its turn to transmit.
const maxTxQueue = 20 * time.Second

// pacer spaces the transmissions that API calls cause, since they all share
// the same airtime.
type pacer struct {
	mu   sync.Mutex
	next time.Time
}

// wait takes the next transmit slot, gap after the previous one.
func (p *pacer) wait(ctx context.Context, gap time.Duration) error {
	p.mu.Lock()
	now := time.Now()
	slot := p.next
	if slot.Before(now) {
		slot = now
	}
	if slot.Sub(now) > maxTxQueue {
		p.mu.Unlock()
		return invalid("too many transmissions are queued; try again shortly")
	}
	p.next = slot.Add(gap)
	p.mu.Unlock()

	t := time.NewTimer(slot.Sub(now))
	defer t.Stop()
	select {
	case <-t.C:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

// pace is called before every over-the-air operation.
func (s *Service) pace(ctx context.Context) error { return s.tx.wait(ctx, s.cfg.TxMinGap) }
