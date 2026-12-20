// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"context"
	"log/slog"
	"time"

	"github.com/vavallee/hoplight/internal/config"
	"github.com/vavallee/hoplight/internal/meshcore/sim"
	"github.com/vavallee/hoplight/internal/simseed"
	"github.com/vavallee/hoplight/internal/store"
)

// simRadio builds the built-in simulated mesh (demo mode), with the
// repeater-workbench scenario nodes. When HOPLIGHT_SIM_SEED_HISTORY is set and
// the database holds no telemetry, neighbour tables or traces yet, it also
// stores that much generated history. It is only called for transport "sim".
func simRadio(ctx context.Context, cfg *config.Config, st *store.Store, log *slog.Logger) *sim.Radio {
	r := sim.New(sim.Options{Seed: cfg.SimSeed, Traffic: true, LossRate: 0.1, Scenarios: true})
	if cfg.SimSeedHistory > 0 {
		seeded, err := simseed.Seed(ctx, st, r, cfg.SimSeedHistory, time.Now())
		switch {
		case err != nil:
			log.Error("seeding simulator history failed", "err", err)
		case seeded:
			log.Info("seeded simulator history", "span", cfg.SimSeedHistory.String())
		default:
			log.Info("simulator history not seeded: the database already has history")
		}
	}
	return r
}
