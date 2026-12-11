// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"

	"github.com/vavallee/hoplight/internal/config"
	"github.com/vavallee/hoplight/internal/events"
	"github.com/vavallee/hoplight/internal/fanout"
	"github.com/vavallee/hoplight/internal/radio"
	"github.com/vavallee/hoplight/internal/store"
)

// addIntegration creates an enabled integration from the command line, with
// the same checks as the API. A running server reads it at its next start.
func addIntegration(args []string) error {
	if len(args) < 2 || len(args) > 3 {
		return errors.New(`usage: hoplight add-integration <type> <name> [config json]  (standard input if omitted or "-")`)
	}
	raw, err := integrationConfig(args[2:], os.Stdin)
	if err != nil {
		return err
	}
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	ctx := context.Background()
	st, err := openStore(ctx, cfg)
	if err != nil {
		return err
	}
	defer func() { _ = st.Close() }()
	log := slog.New(slog.NewTextHandler(io.Discard, nil))
	fan := fanout.New(st, events.New(), log, fanout.Policy{Allow: cfg.EgressAllow})
	// Never connected: only the server may hold the radio.
	fan.Radio = radio.New(cfg.Radio, st, events.New(), log, nil)
	return createIntegration(ctx, st, fan, args[0], args[1], raw)
}

// integrationConfig takes the configuration from the argument or, so that
// secrets stay out of the process list and shell history, from in.
func integrationConfig(args []string, in io.Reader) (json.RawMessage, error) {
	if len(args) == 1 && args[0] != "-" {
		return json.RawMessage(args[0]), nil
	}
	b, err := io.ReadAll(io.LimitReader(in, 1<<20))
	if err != nil {
		return nil, fmt.Errorf("read configuration: %w", err)
	}
	return b, nil
}

func createIntegration(ctx context.Context, st *store.Store, fan *fanout.Manager, typ, name string, cfg json.RawMessage) error {
	existing, err := st.ListIntegrations(ctx)
	if err != nil {
		return err
	}
	for _, in := range existing {
		if in.Name == name {
			return fmt.Errorf("an integration named %q already exists", name)
		}
	}
	if err := fan.Validate(ctx, typ, cfg); err != nil {
		return err
	}
	in, err := st.CreateIntegration(ctx, typ, name, true, cfg)
	if err != nil {
		return err
	}
	fmt.Printf("created integration %d (%s %q); restart the server to start it\n", in.ID, in.Type, in.Name)
	return nil
}
