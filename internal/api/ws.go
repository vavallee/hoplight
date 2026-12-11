// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package api

import (
	"context"
	"encoding/json"
	"net/http"
	"sync"
	"time"

	"github.com/coder/websocket"

	"github.com/vavallee/hoplight/internal/auth"
	"github.com/vavallee/hoplight/internal/events"
)

// maxSocketsPerUser bounds the event streams one user can hold open.
const maxSocketsPerUser = 16

type socketCount struct {
	mu sync.Mutex
	n  map[int64]int
}

func (c *socketCount) acquire(user int64) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.n[user] >= maxSocketsPerUser {
		return false
	}
	if c.n == nil {
		c.n = map[int64]int{}
	}
	c.n[user]++
	return true
}

func (c *socketCount) release(user int64) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.n[user]--; c.n[user] <= 0 {
		delete(c.n, user)
	}
}

// websocket streams bus events to the browser. Each message is one
// events.Event as JSON. Events carrying a permission are delivered only to
// principals holding it. The first message is a "hello" with the current
// radio state so clients can render without a separate fetch.
func (s *Server) websocket(w http.ResponseWriter, r *http.Request) {
	p := auth.FromContext(r.Context())
	if !s.sockets.acquire(p.UserID) {
		writeError(w, http.StatusTooManyRequests, "too many open connections for this user")
		return
	}
	defer s.sockets.release(p.UserID)
	c, err := websocket.Accept(w, r, &websocket.AcceptOptions{
		// Only our own origin may open the socket (cookie auth is ambient).
		OriginPatterns: []string{s.cfg.BaseURL.Host},
	})
	if err != nil {
		return
	}
	defer func() { _ = c.CloseNow() }()
	c.SetReadLimit(4096)

	sub := s.bus.Subscribe(512, func(e events.Event) bool {
		return e.Perm == "" || p.Can(auth.Permission(e.Perm))
	})
	defer sub.Close()

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	// Drain client frames (we expect none beyond pings) so control frames
	// are processed; any read error ends the session.
	go func() {
		defer cancel()
		for {
			if _, _, err := c.Read(ctx); err != nil {
				return
			}
		}
	}()

	send := func(v any) error {
		b, err := json.Marshal(v)
		if err != nil {
			return err
		}
		wctx, wcancel := context.WithTimeout(ctx, 10*time.Second)
		defer wcancel()
		return c.Write(wctx, websocket.MessageText, b)
	}
	if err := send(events.Event{Type: "hello", TS: time.Now().UTC(), Data: map[string]any{"radio": s.radio.State(), "version": Version}}); err != nil {
		return
	}
	ping := time.NewTicker(25 * time.Second)
	defer ping.Stop()
	// The socket was authenticated once, at the upgrade. The credential is
	// checked again on a timer, and before an event when the last check is
	// more than a second old, so nothing is sent long after a logout or a
	// token revocation.
	recheck := time.NewTicker(10 * time.Second)
	defer recheck.Stop()
	checked := time.Now()
	valid := func(maxAge time.Duration) bool {
		if time.Since(checked) < maxAge {
			return true
		}
		checked = time.Now()
		if s.auth.StillValid(ctx, p) {
			return true
		}
		_ = c.Close(websocket.StatusPolicyViolation, "session no longer valid")
		return false
	}
	for {
		select {
		case <-ctx.Done():
			_ = c.Close(websocket.StatusNormalClosure, "")
			return
		case e, ok := <-sub.C:
			if !ok || !valid(time.Second) {
				return
			}
			if err := send(e); err != nil {
				return
			}
		case <-ping.C:
			pctx, pcancel := context.WithTimeout(ctx, 10*time.Second)
			err := c.Ping(pctx)
			pcancel()
			if err != nil {
				return
			}
		case <-recheck.C:
			if !valid(0) {
				return
			}
		}
	}
}
