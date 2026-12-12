// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package radio

import (
	"testing"
	"time"

	"github.com/vavallee/hoplight/internal/events"
	"github.com/vavallee/hoplight/internal/meshcore/protocol"
	"github.com/vavallee/hoplight/internal/meshcore/sim"
)

func TestPollAsksOnlyFavouriteRepeaters(t *testing.T) {
	f := startService(t, sim.Options{Seed: 3})
	rep := f.node(t, func(n sim.NodeInfo) bool { return n.Stored && n.Type == protocol.AdvTypeRepeater && n.Neighbours > 0 })
	key := keyHex(rep)
	// With a saved password the poller logs in when a status request fails.
	pw := "password"
	if err := f.st.SetAdminSecret(f.ctx, key, &pw); err != nil {
		t.Fatal(err)
	}
	yes := true
	if err := f.st.UpdateContactMeta(f.ctx, key, &yes, nil, nil); err != nil {
		t.Fatal(err)
	}
	sub := f.svc.bus.Subscribe(64, func(e events.Event) bool { return e.Type == events.StatusResult })
	defer sub.Close()
	f.svc.pollRound(Patient(f.ctx))
	got := map[string]bool{}
	timeout := time.After(10 * time.Second)
	for len(got) == 0 {
		select {
		case e := <-sub.C:
			got[e.Data.(map[string]any)["public_key"].(string)] = true
		case <-timeout:
			t.Fatal("no status result")
		}
	}
	if len(got) != 1 || !got[key] {
		t.Fatalf("status from %v, want only %s", got, key)
	}
	pts, err := f.st.TelemetryHistory(f.ctx, key, "status", 0, 10)
	if err != nil || len(pts) == 0 {
		t.Fatalf("status not stored: %v %d", err, len(pts))
	}
}
