// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"github.com/vavallee/hoplight/internal/config"
	"github.com/vavallee/hoplight/internal/meshcore/sim"
	"github.com/vavallee/hoplight/internal/radio"
)

// simDialer returns a dialer for the built-in simulated mesh (demo mode).
func simDialer(cfg *config.Config) radio.Dialer {
	r := sim.New(sim.Options{Seed: cfg.SimSeed, Traffic: true, LossRate: 0.1})
	return r.Dial
}
