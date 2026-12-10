// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package radio

import (
	"testing"
	"time"

	"github.com/vavallee/hoplight/internal/meshcore/sim"
	"github.com/vavallee/hoplight/internal/store"
)

// Messages heard over the air carry the relays of each copy.
func TestMessagePathsFromSimulator(t *testing.T) {
	f := startService(t, sim.Options{Seed: 3, HopDelay: time.Millisecond, Traffic: true, TrafficInterval: 5 * time.Millisecond})
	deadline := time.Now().Add(15 * time.Second)
	found := map[string]bool{}
	for time.Now().Before(deadline) && (!found["channel"] || !found["dm"]) {
		time.Sleep(100 * time.Millisecond)
		ms, err := f.st.ListMessages(f.ctx, store.MessageFilter{Limit: 500})
		if err != nil {
			t.Fatal(err)
		}
		refs := make([]*store.Message, len(ms))
		for i := range ms {
			refs[i] = &ms[i]
		}
		f.svc.AttachPaths(f.ctx, refs...)
		for _, m := range refs {
			for _, p := range m.Paths {
				if p.PacketID != 0 && len(p.Hops) > 0 && m.Direction == "in" {
					found[m.Kind] = true
				}
			}
		}
	}
	if !found["channel"] || !found["dm"] {
		t.Fatalf("messages with relayed copies: %v", found)
	}
}
