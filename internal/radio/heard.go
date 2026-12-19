// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package radio

import (
	"context"

	"github.com/vavallee/hoplight/internal/events"
	"github.com/vavallee/hoplight/internal/meshcore/protocol"
	"github.com/vavallee/hoplight/internal/store"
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
// known relay shares marks none of them. Relays are looked up in the store, not
// in the cached path resolver, which can be up to resolverTTL out of date.
func (s *Service) heardRelays(ctx context.Context, hashes []string) {
	done := map[string]bool{}
	for _, h := range hashes {
		contacts, err := s.store.ContactsByPrefix(ctx, h)
		if err != nil {
			continue
		}
		var relays []store.Contact
		for _, c := range contacts {
			if c.Type == int(protocol.AdvTypeRepeater) || c.Type == int(protocol.AdvTypeRoom) {
				relays = append(relays, c)
			}
		}
		if len(relays) == 1 && !done[relays[0].PublicKey] {
			done[relays[0].PublicKey] = true
			s.heard(ctx, relays[0].PublicKey)
		}
	}
}
