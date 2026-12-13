// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package radio

import (
	"context"

	"github.com/vavallee/hoplight/internal/events"
)

// heard records that a node has just shown it is alive, by answering a request
// or forwarding a trace. Signal and hop figures are left as they are.
func (s *Service) heard(ctx context.Context, key string) {
	if err := s.store.TouchContactHeard(ctx, key, nil, nil, nil); err != nil {
		s.log.Warn("record node as heard", "err", err)
		return
	}
	if c, err := s.store.ContactByKey(ctx, key); err == nil {
		s.bus.Publish(events.ContactUpserted, c)
	}
}

// heardRelays marks the relays of an answered trace. A hash that more than one
// known relay shares marks none of them.
func (s *Service) heardRelays(ctx context.Context, hashes []string) {
	r := s.Resolver(ctx)
	done := map[string]bool{}
	for _, h := range hashes {
		if m := r.Matches(h); len(m) == 1 && !done[m[0].PublicKey] {
			done[m[0].PublicKey] = true
			s.heard(ctx, m[0].PublicKey)
		}
	}
}
