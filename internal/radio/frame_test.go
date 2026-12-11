// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package radio

import (
	"errors"
	"strings"
	"testing"

	"github.com/vavallee/hoplight/internal/meshcore/sim"
	"github.com/vavallee/hoplight/internal/meshcore/transport"
)

func TestOversizedCommandKeepsTheSession(t *testing.T) {
	f := startService(t, sim.Options{Seed: 3})
	if _, err := f.svc.CompanionCLI(f.ctx, strings.Repeat("a", 400)); !errors.Is(err, transport.ErrFrameTooLarge) {
		t.Fatalf("err = %v, want ErrFrameTooLarge", err)
	}
	if _, err := f.svc.CompanionCLI(f.ctx, "ver"); err != nil {
		t.Fatalf("radio unusable afterwards: %v", err)
	}
}
