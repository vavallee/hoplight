// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"context"
	"encoding/json"
	"errors"
	"os"

	"github.com/vavallee/hoplight/internal/config"
	"github.com/vavallee/hoplight/internal/importer"
)

// importRemoteTerm imports a RemoteTerm database into the configured data
// directory. Run it with the server stopped, against a copy of RemoteTerm's
// meshcore.db (e.g. kubectl cp from its volume).
func importRemoteTerm(args []string) error {
	if len(args) != 1 {
		return errors.New("usage: hoplight import-remoteterm <path to meshcore.db>")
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
	res, err := importer.RemoteTerm(ctx, args[0], st)
	enc := json.NewEncoder(os.Stdout)
	enc.SetIndent("", "  ")
	_ = enc.Encode(res)
	return err
}
