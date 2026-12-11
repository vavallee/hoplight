// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package auth

import (
	"context"
	"io"
	"log/slog"
	"path/filepath"
	"testing"

	"github.com/vavallee/hoplight/internal/config"
	"github.com/vavallee/hoplight/internal/secretbox"
	"github.com/vavallee/hoplight/internal/store"
)

func TestBootstrapLeavesAnExistingAdminAlone(t *testing.T) {
	ctx := context.Background()
	box, err := secretbox.New(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(ctx, filepath.Join(t.TempDir(), "a.db"), box)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = st.Close() }()
	cfg := &config.Config{Auth: config.AuthConfig{Mode: config.AuthLocal, BootstrapAdminPassword: "bootstrap-password-1"}}
	s := New(cfg, st, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err := s.Bootstrap(ctx); err != nil {
		t.Fatal(err)
	}
	u, err := st.UserByUsername(ctx, "admin")
	if err != nil {
		t.Fatal(err)
	}
	changed, err := HashPassword("the-operator-changed-it")
	if err != nil {
		t.Fatal(err)
	}
	if err := st.SetPassword(ctx, u.ID, changed); err != nil {
		t.Fatal(err)
	}
	if err := s.Bootstrap(ctx); err != nil { // restart
		t.Fatal(err)
	}
	u, err = st.UserByUsername(ctx, "admin")
	if err != nil {
		t.Fatal(err)
	}
	if !VerifyPassword(u.PasswordHash, "the-operator-changed-it") {
		t.Fatal("restart replaced the changed password")
	}
}
