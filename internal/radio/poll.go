// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package radio

import (
	"context"
	"time"

	"github.com/vavallee/hoplight/internal/meshcore/protocol"
	"github.com/vavallee/hoplight/internal/store"
)

// pollRepeaters asks every favourite repeater and room server for its status
// and telemetry once per interval, and repeaters for their neighbour table at
// most once per neighbourPollEvery, so that their figures reach the metrics
// exporters without anyone asking. Each request is a transmission: they wait
// their turn behind other requests, and a login is sent only when a status
// request goes unanswered and a password is saved.
func (s *Service) pollRepeaters(ctx context.Context, every, first time.Duration) {
	s.log.Info("repeater polling on", "interval", every)
	timer := time.NewTimer(first)
	defer timer.Stop()
	lastNeighbours := map[string]time.Time{}
	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
		}
		s.pollRound(Patient(ctx), lastNeighbours)
		timer.Reset(every)
	}
}

func (s *Service) pollRound(ctx context.Context, lastNeighbours map[string]time.Time) {
	if s.State().State != StateConnected {
		return
	}
	var targets []store.Contact
	for _, t := range []int{int(protocol.AdvTypeRepeater), int(protocol.AdvTypeRoom)} {
		cs, err := s.store.ListContacts(ctx, store.ContactFilter{Type: t})
		if err != nil {
			s.log.Warn("repeater poll: list contacts", "err", err)
			return
		}
		for _, c := range cs {
			if c.Favorite && !c.Blocked {
				targets = append(targets, c)
			}
		}
	}
	ok, failed := 0, 0
	for _, c := range targets {
		if ctx.Err() != nil || s.State().State != StateConnected {
			return
		}
		if s.pollOne(ctx, c, lastNeighbours) {
			ok++
		} else {
			failed++
		}
	}
	if len(targets) > 0 {
		s.log.Info("repeater poll done", "answered", ok, "silent", failed)
	}
}

// neighbourPollEvery spaces neighbour-table requests. A repeater updates an
// entry only when it hears that neighbour directly, so hourly is enough.
const neighbourPollEvery = time.Hour

// pollOne reports whether the node answered the status request.
func (s *Service) pollOne(ctx context.Context, c store.Contact, lastNeighbours map[string]time.Time) bool {
	_, err := s.Status(ctx, c.PublicKey)
	if err != nil && c.HasAdminSecret && ctx.Err() == nil {
		if lr, lerr := s.Login(ctx, c.PublicKey, "", true, false); lerr == nil && lr.OK {
			_, err = s.Status(ctx, c.PublicKey)
		}
	}
	if err != nil {
		s.log.Debug("repeater poll: no status", "node", c.Name, "err", err)
		return false
	}
	if _, err := s.Telemetry(ctx, c.PublicKey); err != nil {
		s.log.Debug("repeater poll: no telemetry", "node", c.Name, "err", err)
	}
	if c.Type == int(protocol.AdvTypeRepeater) && time.Since(lastNeighbours[c.PublicKey]) >= neighbourPollEvery && ctx.Err() == nil {
		lastNeighbours[c.PublicKey] = time.Now()
		if _, err := s.Neighbours(ctx, c.PublicKey); err != nil {
			s.log.Debug("repeater poll: no neighbours", "node", c.Name, "err", err)
		}
	}
	return true
}
