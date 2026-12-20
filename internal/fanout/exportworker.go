// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package fanout

import (
	"context"
	"fmt"
	"slices"
	"time"

	"github.com/vavallee/hoplight/internal/tsdb"
)

const (
	pointQueue     = 4096             // points waiting for a worker
	pointBatch     = 1000             // a batch this size is written at once
	pointFlush     = 10 * time.Second // otherwise points are written this often
	pointBuffer    = 50_000           // kept while the destination is down; older points are dropped
	pointMaxDelay  = 5 * time.Minute  // longest wait between retries
	nodesHeardTick = time.Minute
)

// runPoints converts bus events into points and hands them to every
// metrics exporter. Nothing is converted while there is none.
func (m *Manager) runPoints(ctx context.Context) {
	sub := m.bus.Subscribe(4096, nil)
	defer sub.Close()
	name := tsdb.StoreNamer(m.store)
	var reach tsdb.ReachabilityTracker
	tick := time.NewTicker(nodesHeardTick)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case e, ok := <-sub.C:
			if !ok {
				return
			}
			if !m.hasPointSinks() {
				continue
			}
			m.dispatchPoints(tsdb.FromEvent(ctx, e, name))
		case now := <-tick.C:
			if !m.hasPointSinks() {
				continue
			}
			pts, err := tsdb.NodesHeard(ctx, m.store, now.UTC())
			if err != nil {
				m.log.Warn("metrics: count nodes", "err", err)
				continue
			}
			m.dispatchPoints(pts)
			rp, err := reach.Reachability(ctx, m.store, m.RepeaterPoll, now.UTC())
			if err != nil {
				m.log.Warn("metrics: reachability", "err", err)
				continue
			}
			m.dispatchPoints(rp)
		}
	}
}

func (m *Manager) hasPointSinks() bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, w := range m.workers {
		if w.pts != nil {
			return true
		}
	}
	return false
}

func (m *Manager) dispatchPoints(pts []tsdb.Point) {
	if len(pts) == 0 {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, w := range m.workers {
		if w.pts == nil {
			continue
		}
		want := w.sink.(pointSink).measurements()
		for _, p := range pts {
			if len(want) > 0 && !slices.Contains(want, p.Measurement) {
				continue
			}
			select {
			case w.pts <- p:
			default:
				m.log.Warn("metrics queue full; dropping point", "integration", w.name, "measurement", p.Measurement)
			}
		}
	}
}

// workPoints batches points for one exporter. While the destination fails,
// points are kept (up to pointBuffer) and the write is retried with a
// growing delay; the state is recorded when it changes, and a success at
// most once a minute.
func (m *Manager) workPoints(ctx context.Context, w *worker, s pointSink) {
	defer m.wg.Done()
	defer close(w.done)
	var (
		buf       []tsdb.Point
		delay     time.Duration
		nextTry   time.Time
		lastState = "unset"
		lastOK    time.Time
		dropped   int
	)
	record := func(msg string) {
		now := time.Now()
		if msg == lastState && (msg != "" || now.Sub(lastOK) < time.Minute) {
			return
		}
		if msg == "" {
			lastOK = now
		} else {
			m.log.Warn("metrics export failed", "integration", w.name, "err", msg)
		}
		lastState = msg
		_ = m.store.IntegrationResult(context.Background(), w.id, msg)
	}
	flush := func(ctx context.Context) {
		if len(buf) == 0 || time.Now().Before(nextTry) {
			return
		}
		wctx, cancel := context.WithTimeout(ctx, 30*time.Second)
		err := writeSafely(wctx, s, buf)
		cancel()
		if err != nil {
			delay = min(max(2*delay, pointFlush), pointMaxDelay)
			nextTry = time.Now().Add(delay)
			msg := ScrubURLs(err.Error())
			if dropped > 0 {
				msg += fmt.Sprintf(" (%d older points dropped)", dropped)
			}
			record(msg)
			return
		}
		buf, delay, nextTry, dropped = buf[:0], 0, time.Time{}, 0
		record("")
	}
	tick := time.NewTicker(pointFlush)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			// A reload or shutdown: one last short attempt.
			fctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			nextTry = time.Time{}
			flush(fctx)
			cancel()
			return
		case p := <-w.pts:
			buf = append(buf, p)
			if len(buf) > pointBuffer {
				n := pointBuffer / 10
				buf = append(buf[:0], buf[n:]...)
				dropped += n
			}
			if len(buf) >= pointBatch {
				flush(ctx)
			}
		case <-tick.C:
			flush(ctx)
		}
	}
}

// writeSafely turns a panic in an exporter into an error.
func writeSafely(ctx context.Context, s pointSink, pts []tsdb.Point) (err error) {
	defer func() {
		if v := recover(); v != nil {
			err = fmt.Errorf("panic: %v", v)
		}
	}()
	return s.writePoints(ctx, pts)
}
