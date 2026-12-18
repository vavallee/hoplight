// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package radio

import (
	"testing"
	"time"

	"github.com/vavallee/hoplight/internal/meshcore/sim"
)

func TestContactLabelShowsNameAndHash(t *testing.T) {
	f := startService(t, sim.Options{Seed: 3})
	self := f.svc.State().Self
	if self == nil {
		t.Fatal("no self info")
	}
	if got, want := f.svc.contactLabel(f.ctx, self.PublicKeyHex[:8]), self.Name+" ("+self.PublicKeyHex[:8]+")"; got != want {
		t.Errorf("self label %q, want %q", got, want)
	}
	n := f.node(t, func(n sim.NodeInfo) bool { return n.Stored && n.Name != "" })
	k := keyHex(n)[:8]
	eventually(t, 5*time.Second, "contact stored", func() bool {
		cs, err := f.st.ContactsByPrefix(f.ctx, k)
		return err == nil && len(cs) == 1
	})
	if got, want := f.svc.contactLabel(f.ctx, k), n.Name+" ("+k+")"; got != want {
		t.Errorf("contact label %q, want %q", got, want)
	}
	if got := f.svc.contactLabel(f.ctx, "ffffffffffff"); got != "ffffffffffff" {
		t.Errorf("unknown prefix label %q, want it bare", got)
	}
}
