// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"strings"

	"github.com/vavallee/hoplight/internal/auth"
	"github.com/vavallee/hoplight/internal/config"
	"github.com/vavallee/hoplight/internal/store"
)

// resetPassword sets a local account's password from standard input, so it
// never appears in the process list. It is the way back in when a password is
// lost.
func resetPassword(args []string, in io.Reader) error {
	if len(args) != 1 {
		return errors.New(`usage: hoplight reset-password <username>  (new password on standard input)`)
	}
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	line, err := bufio.NewReader(in).ReadString('\n')
	if err != nil && !errors.Is(err, io.EOF) {
		return err
	}
	ctx := context.Background()
	st, err := openStore(ctx, cfg)
	if err != nil {
		return err
	}
	defer func() { _ = st.Close() }()
	return setPassword(ctx, st, args[0], strings.TrimRight(line, "\r\n"))
}

func setPassword(ctx context.Context, st *store.Store, username, password string) error {
	u, err := st.UserByUsername(ctx, username)
	if err != nil {
		return fmt.Errorf("user %q: %w", username, err)
	}
	if u.Source != "local" {
		return fmt.Errorf("%q signs in through %s and has no password here", username, u.Source)
	}
	hash, err := auth.HashPassword(password)
	if err != nil {
		return err
	}
	enabled := false
	var role *string
	if username == "admin" {
		r := auth.RoleAdmin
		role = &r
	}
	if err := st.UpdateUser(ctx, u.ID, role, &enabled); err != nil {
		return err
	}
	if err := st.SetPassword(ctx, u.ID, hash); err != nil {
		return err
	}
	fmt.Printf("password set for %q; existing sessions ended\n", username)
	return nil
}
