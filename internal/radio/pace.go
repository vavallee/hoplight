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

// TxState is the transmit pacing a request would meet now. It is read-only.
type TxState struct {
	// MinGapMS is the least time between two transmissions (HOPLIGHT_RADIO_TX_MIN_GAP).
	MinGapMS int64 `json:"min_gap_ms"`
	// NextAllowedAt is when the next transmission may start, Unix ms; null
	// when one could start now.
	NextAllowedAt *int64 `json:"next_allowed_at"`
	// Queued is how many requests are waiting for a slot.
	Queued int `json:"queued"`
	// EstimatedWaitMS is how long a request made now would wait: the time to
	// the next slot plus MinGapMS for each request already queued.
	EstimatedWaitMS int64 `json:"estimated_wait_ms"`
	// QueueLimitMS is the longest an interactive request waits; Busy is true
	// when EstimatedWaitMS exceeds it, so a new request is refused. Diagnostic
	// runs and the poller wait however long it takes.
	QueueLimitMS int64 `json:"queue_limit_ms"`
	Busy         bool  `json:"busy"`
	// UserLimitPerMinute and UserUsed are the calling user's allowance of
	// transmissions per minute and how many they have started in the last
	// minute. Zero when the caller is not a signed-in user.
	UserLimitPerMinute int `json:"user_limit_per_minute"`
	UserUsed           int `json:"user_used"`
}

// state reads the shared queue; gap is the configured minimum gap.
func (p *pacer) state(gap time.Duration) TxState {
	p.mu.Lock()
	defer p.mu.Unlock()
	st := TxState{MinGapMS: gap.Milliseconds(), Queued: p.waiting, QueueLimitMS: maxTxQueue.Milliseconds()}
	var wait time.Duration
	if d := time.Until(p.next); d > 0 {
		at := p.next.UnixMilli()
		st.NextAllowedAt = &at
		wait = d + time.Duration(p.waiting)*gap
		st.Busy = wait > maxTxQueue
	} else {
		wait = time.Duration(p.waiting) * gap
	}
	st.EstimatedWaitMS = wait.Milliseconds()
	return st
}

type userTx struct{ Limit, Used int }

// userState counts what user has started in the last minute before now.
func (p *pacer) userState(user int64, now time.Time) userTx {
	p.mu.Lock()
	defer p.mu.Unlock()
	n := 0
	for _, t := range p.users[user] {
		if now.Sub(t) < time.Minute {
			n++
		}
	}
	return userTx{Limit: userTxPerMinute, Used: n}
}

// TxState reports the pacing a request from ctx's user would meet now.
func (s *Service) TxState(ctx context.Context) TxState {
	st := s.tx.state(s.cfg.TxMinGap)
	if p := auth.FromContext(ctx); p != nil {
		u := s.tx.userState(p.UserID, time.Now())
		st.UserLimitPerMinute, st.UserUsed = u.Limit, u.Used
	}
	return st
}
