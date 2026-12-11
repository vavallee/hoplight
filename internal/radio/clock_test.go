// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package radio

import (
	"testing"

	"github.com/vavallee/hoplight/internal/meshcore/sim"
)

func TestUnsynchronisedHostDoesNotSetClocks(t *testing.T) {
	f := startService(t, sim.Options{Seed: 3})
	f.svc.clockSynced = func() bool { return false }
	if err := f.svc.SyncClock(f.ctx); err == nil {
		t.Fatal("radio clock set from an unsynchronised host")
	}
}
