// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package radio

import (
	"context"
	"sync"
	"time"

	"github.com/vavallee/hoplight/internal/auth"
)

const (
	// maxTxQueue is the longest an API request waits for its turn to transmit.
	maxTxQueue = 20 * time.Second
	// userTxPerMinute is how many over-the-air operations one user may start
	// in a minute.
	userTxPerMinute = 20
)

var errTxBusy = "too many transmissions are queued; try again shortly"

type patientKey struct{}

// Patient marks a context whose transmissions wait for their turn however long
// the queue is, as a diagnostic run does.
func Patient(ctx context.Context) context.Context { return context.WithValue(ctx, patientKey{}, true) }

// pacer spaces transmissions, since they all share the same airtime. A turn is
// taken only when the transmission is about to happen, so a request that gives
// up while waiting costs the others nothing.
type pacer struct {
	mu      sync.Mutex
	next    time.Time
	waiting int
	users   map[int64][]time.Time
}

// admit counts one operation against a user's rate.
func (p *pacer) admit(user int64, now time.Time) error {
	p.mu.Lock()
	defer p.mu.Unlock()
	recent := p.users[user][:0]
	for _, t := range p.users[user] {
		if now.Sub(t) < time.Minute {
			recent = append(recent, t)
		}
	}
	if len(recent) >= userTxPerMinute {
		p.users[user] = recent
		return invalid("you have started too many transmissions in the last minute")
	}
	if p.users == nil {
		p.users = map[int64][]time.Time{}
	}
	p.users[user] = append(recent, now)
	return nil
}

// wait takes the next transmit slot, gap after the previous one.
func (p *pacer) wait(ctx context.Context, gap time.Duration) error {
	patient, _ := ctx.Value(patientKey{}).(bool)
	p.mu.Lock()
	defer p.mu.Unlock()
	if d := time.Until(p.next); !patient && d > 0 && d+time.Duration(p.waiting)*gap > maxTxQueue {
		return invalid("%s", errTxBusy)
	}
	p.waiting++
	defer func() { p.waiting-- }()
	for {
		d := time.Until(p.next)
		if d <= 0 {
			p.next = time.Now().Add(gap)
			return nil
		}
		p.mu.Unlock()
		t := time.NewTimer(d)
		select {
		case <-t.C:
			p.mu.Lock()
		case <-ctx.Done():
			t.Stop()
			p.mu.Lock()
			return ctx.Err()
		}
	}
}

// pace is called before every over-the-air operation.
func (s *Service) pace(ctx context.Context) error {
	if p := auth.FromContext(ctx); p != nil {
		if err := s.tx.admit(p.UserID, time.Now()); err != nil {
			return err
		}
	}
	return s.tx.wait(ctx, s.cfg.TxMinGap)
}
