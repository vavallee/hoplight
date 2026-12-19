// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package store

import (
	"context"
	"errors"
	"testing"
	"time"
)

func mustUser(t *testing.T, s *Store, name, role string) *User {
	t.Helper()
	u, err := s.UpsertLocalUser(context.Background(), name, "hash-"+name, role)
	if err != nil {
		t.Fatal(err)
	}
	return u
}

func mustSession(t *testing.T, s *Store, userID int64, hash string, expires, lastSeen int64) {
	t.Helper()
	if err := s.CreateSession(context.Background(), Session{IDHash: hash, UserID: userID, CSRFToken: "c", CreatedAt: 1, ExpiresAt: expires, LastSeenAt: lastSeen}); err != nil {
		t.Fatal(err)
	}
}

func TestLocalUpsertNeverTakesOverAnExternalAccount(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	ext, err := s.UpsertExternalUser(ctx, User{Username: "carol", Source: "oidc", OIDCIssuer: "https://id.example.net", OIDCSubject: "sub-1", Role: "viewer"})
	if err != nil {
		t.Fatal(err)
	}
	got, err := s.UpsertLocalUser(ctx, "carol", "attacker-hash", "admin")
	if err != nil {
		t.Fatal(err)
	}
	if got.ID != ext.ID || got.PasswordHash != "" || got.Role != "viewer" || got.Source != "oidc" {
		t.Fatalf("a local upsert changed an SSO account: %+v", got)
	}
}

func TestLocalUpsertUpdatesPasswordAndRoleOfLocalAccounts(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	first := mustUser(t, s, "admin", "viewer")
	second, err := s.UpsertLocalUser(ctx, "admin", "new-hash", "admin")
	if err != nil || second.ID != first.ID || second.PasswordHash != "new-hash" || second.Role != "admin" {
		t.Fatalf("%+v %v", second, err)
	}
}

func TestRolesAreConstrainedByTheSchema(t *testing.T) {
	if _, err := testStore(t).UpsertLocalUser(context.Background(), "x", "h", "root"); err == nil {
		t.Fatal("an unknown role was stored")
	}
}

func TestExternalUserRoleFollowsTheProviderAtEachLogin(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	id := User{Username: "carol", Email: "carol@example.net", Source: "oidc", OIDCIssuer: "https://id.example.net", OIDCSubject: "sub-1", Role: "admin"}
	first, err := s.UpsertExternalUser(ctx, id)
	if err != nil || first.Role != "admin" {
		t.Fatal(err)
	}
	id.Role, id.DisplayName = "viewer", "Carol"
	again, err := s.UpsertExternalUser(ctx, id)
	if err != nil || again.ID != first.ID || again.Role != "viewer" || again.DisplayName != "Carol" {
		t.Fatalf("demotion at the IdP not applied: %+v %v", again, err)
	}
	other := id
	other.OIDCSubject = "sub-2"
	clash, err := s.UpsertExternalUser(ctx, other)
	if err != nil || clash.ID == first.ID || clash.Username != "carol-oidc" {
		t.Fatalf("a different subject must be a different account: %+v %v", clash, err)
	}
}

func TestDisablingAUserEndsTheirSessions(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	u := mustUser(t, s, "viewer", "viewer")
	mustSession(t, s, u.ID, "h1", time.Now().Unix()+100, time.Now().Unix())
	yes := true
	if err := s.UpdateUser(ctx, u.ID, nil, &yes); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SessionByHash(ctx, "h1"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("session survives disabling: %v", err)
	}
	got, _ := s.UserByID(ctx, u.ID)
	if !got.Disabled {
		t.Error("user not disabled")
	}
	no := false
	_ = s.UpdateUser(ctx, u.ID, nil, &no)
	if got, _ = s.UserByID(ctx, u.ID); got.Disabled {
		t.Error("user not re-enabled")
	}
}

func TestChangingAPasswordEndsSessionsAndOnlyForLocalAccounts(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	u := mustUser(t, s, "admin", "admin")
	mustSession(t, s, u.ID, "h1", time.Now().Unix()+100, time.Now().Unix())
	if err := s.SetPassword(ctx, u.ID, "fresh"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SessionByHash(ctx, "h1"); !errors.Is(err, ErrNotFound) {
		t.Error("session survives a password change")
	}
	if got, _ := s.UserByID(ctx, u.ID); got.PasswordHash != "fresh" {
		t.Error("password not changed")
	}
	ext, _ := s.UpsertExternalUser(ctx, User{Username: "sso", Source: "proxy", Role: "viewer"})
	if err := s.SetPassword(ctx, ext.ID, "sneaky"); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.UserByID(ctx, ext.ID); got.PasswordHash != "" {
		t.Error("a password was set on an external account")
	}
}

func TestCountAdminsIgnoresDisabledAndOtherRoles(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	if n, _ := s.CountAdmins(ctx); n != 0 {
		t.Fatalf("empty database has %d admins", n)
	}
	a := mustUser(t, s, "a", "admin")
	mustUser(t, s, "b", "admin")
	mustUser(t, s, "v", "viewer")
	yes := true
	_ = s.UpdateUser(ctx, a.ID, nil, &yes)
	if n, _ := s.CountAdmins(ctx); n != 1 {
		t.Fatalf("CountAdmins = %d, want 1", n)
	}
	role := "viewer"
	_ = s.UpdateUser(ctx, a.ID, &role, nil)
	users, _ := s.ListUsers(ctx)
	if len(users) != 3 || users[0].Username != "a" || users[0].Role != "viewer" {
		t.Errorf("ListUsers: %+v", users)
	}
}

func TestDeletingAUserRemovesSessionsAndTokens(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	u := mustUser(t, s, "gone", "viewer")
	mustSession(t, s, u.ID, "h1", time.Now().Unix()+100, time.Now().Unix())
	id, err := s.CreateAPIToken(ctx, APIToken{UserID: u.ID, Name: "t", Prefix: "abc", Hash: "th", Scopes: []string{"read"}})
	if err != nil {
		t.Fatal(err)
	}
	if err := s.DeleteUser(ctx, u.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SessionByHash(ctx, "h1"); !errors.Is(err, ErrNotFound) {
		t.Error("session left behind")
	}
	if _, err := s.APITokenByID(ctx, id); !errors.Is(err, ErrNotFound) {
		t.Error("token left behind")
	}
	if _, err := s.UserByUsername(ctx, "gone"); !errors.Is(err, ErrNotFound) {
		t.Error("user left behind")
	}
}

func TestPurgeSessionsDropsExpiredAndIdle(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	u := mustUser(t, s, "u", "viewer")
	nowTS := time.Now().Unix()
	mustSession(t, s, u.ID, "live", nowTS+1000, nowTS)
	mustSession(t, s, u.ID, "expired", nowTS-10, nowTS)
	mustSession(t, s, u.ID, "idle", nowTS+1000, nowTS-5000)
	if err := s.PurgeSessions(ctx, nowTS-1000); err != nil {
		t.Fatal(err)
	}
	for hash, want := range map[string]bool{"live": true, "expired": false, "idle": false} {
		_, err := s.SessionByHash(ctx, hash)
		if (err == nil) != want {
			t.Errorf("%s kept=%v, want %v", hash, err == nil, want)
		}
	}
}

func TestSessionTouch(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	u := mustUser(t, s, "u", "viewer")
	mustSession(t, s, u.ID, "h", 9999999999, 10)
	if err := s.TouchSession(ctx, "h", 500); err != nil {
		t.Fatal(err)
	}
	if ss, _ := s.SessionByHash(ctx, "h"); ss.LastSeenAt != 500 {
		t.Errorf("last seen %d", ss.LastSeenAt)
	}
}

func TestAPITokenLifecycle(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	clock := fixedClock(t, time.Unix(10_000, 0))
	a, b := mustUser(t, s, "a", "admin"), mustUser(t, s, "b", "viewer")
	id, err := s.CreateAPIToken(ctx, APIToken{UserID: a.ID, Name: "ci", Prefix: "abcd1234", Hash: "hash-a", Scopes: []string{"read", "messages:send"}, ExpiresAt: 20_000})
	if err != nil {
		t.Fatal(err)
	}
	_, _ = s.CreateAPIToken(ctx, APIToken{UserID: b.ID, Name: "other", Prefix: "zzzz", Hash: "hash-b"})
	tok, err := s.APITokenByHash(ctx, "hash-a")
	if err != nil || tok.ID != id || tok.Username != "a" || len(tok.Scopes) != 2 || tok.Scopes[1] != "messages:send" || tok.ExpiresAt != 20_000 {
		t.Fatalf("%+v %v", tok, err)
	}
	if _, err := s.APITokenByHash(ctx, "nope"); !errors.Is(err, ErrNotFound) {
		t.Errorf("unknown hash: %v", err)
	}
	if all, _ := s.ListAPITokens(ctx, 0); len(all) != 2 {
		t.Errorf("all tokens: %d", len(all))
	}
	if mine, _ := s.ListAPITokens(ctx, a.ID); len(mine) != 1 || mine[0].Name != "ci" {
		t.Errorf("own tokens: %+v", mine)
	}
	if empty, _ := s.APITokenByHash(ctx, "hash-b"); len(empty.Scopes) != 0 {
		t.Errorf("a token with no scopes: %v", empty.Scopes)
	}

	_ = s.TouchAPIToken(ctx, id)
	*clock = clock.Add(30 * time.Second)
	_ = s.TouchAPIToken(ctx, id)
	if tok, _ = s.APITokenByID(ctx, id); tok.LastUsedAt != 10_000 {
		t.Errorf("use recorded more than once a minute: %d", tok.LastUsedAt)
	}
	*clock = clock.Add(61 * time.Second)
	_ = s.TouchAPIToken(ctx, id)
	if tok, _ = s.APITokenByID(ctx, id); tok.LastUsedAt != 10_091 {
		t.Errorf("last used %d", tok.LastUsedAt)
	}

	if err := s.RevokeAPIToken(ctx, id); err != nil {
		t.Fatal(err)
	}
	revokedAt := clock.Unix()
	*clock = clock.Add(time.Hour)
	_ = s.RevokeAPIToken(ctx, id)
	if tok, _ = s.APITokenByID(ctx, id); tok.RevokedAt != revokedAt {
		t.Errorf("revoking twice moved the revocation time: %d", tok.RevokedAt)
	}
}
