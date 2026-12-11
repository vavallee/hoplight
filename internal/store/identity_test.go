// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package store

import (
	"context"
	"path/filepath"
	"testing"

	"github.com/vavallee/hoplight/internal/secretbox"
)

func testStore(t *testing.T) *Store {
	t.Helper()
	box, err := secretbox.New(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	s, err := Open(context.Background(), filepath.Join(t.TempDir(), "t.db"), box)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = s.Close() })
	return s
}

func TestProxyUserNameClash(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	local, err := s.UpsertLocalUser(ctx, "bob", "x", "viewer")
	if err != nil {
		t.Fatal(err)
	}
	proxy := func(name string) *User {
		u, err := s.UpsertExternalUser(ctx, User{Source: "proxy", Username: name, Role: "viewer"})
		if err != nil {
			t.Fatal(err)
		}
		return u
	}
	first, again, other := proxy("bob"), proxy("bob"), proxy("bob-proxy")
	if first.ID == local.ID || first.ID != again.ID {
		t.Fatalf("proxy bob: ids %d then %d, local %d", first.ID, again.ID, local.ID)
	}
	if other.ID == first.ID {
		t.Fatalf("proxy user bob-proxy took over account %d", first.ID)
	}
}

func TestProxyUserFromBeforeSubjectIsAdopted(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	if _, err := s.DB.ExecContext(ctx, `INSERT INTO users(username, source, role, created_at) VALUES ('amy', 'proxy', 'viewer', 1)`); err != nil {
		t.Fatal(err)
	}
	old, err := s.UserByUsername(ctx, "amy")
	if err != nil {
		t.Fatal(err)
	}
	u, err := s.UpsertExternalUser(ctx, User{Source: "proxy", Username: "amy", Role: "viewer"})
	if err != nil || u.ID != old.ID {
		t.Fatalf("got %+v, %v; want account %d", u, err, old.ID)
	}
}

func TestProxyUserNamedLikeASuffixKeepsTheAccount(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	if _, err := s.DB.ExecContext(ctx, `INSERT INTO users(username, source, role, disabled, created_at) VALUES ('ci-proxy', 'proxy', 'viewer', 1, 1)`); err != nil {
		t.Fatal(err)
	}
	u, err := s.UpsertExternalUser(ctx, User{Source: "proxy", Username: "ci-proxy", Role: "viewer"})
	if err != nil || u.Username != "ci-proxy" || !u.Disabled {
		t.Fatalf("got %+v, %v; want the existing disabled account", u, err)
	}
}
