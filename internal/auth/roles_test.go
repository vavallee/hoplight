// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package auth

import (
	"context"
	"slices"
	"strings"
	"testing"
)

func TestRolePermissionsAreNested(t *testing.T) {
	viewer := newPrincipal(1, "v", RoleViewer, "session", nil)
	operator := newPrincipal(2, "o", RoleOperator, "session", nil)
	admin := newPrincipal(3, "a", RoleAdmin, "session", nil)

	if got := viewer.Permissions(); !slices.Equal(got, []string{"read"}) {
		t.Errorf("viewer: %v", got)
	}
	for _, perm := range []Permission{PermRepeaterAdmin, PermRadioConfig, PermSecrets, PermAdmin} {
		if operator.Can(perm) {
			t.Errorf("operator holds %s", perm)
		}
	}
	for _, perm := range []Permission{PermRead, PermMessagesSend, PermDiagnose} {
		if !operator.Can(perm) {
			t.Errorf("operator lacks %s", perm)
		}
	}
	for _, perm := range AllPermissions {
		if !admin.Can(perm) {
			t.Errorf("admin lacks %s", perm)
		}
	}
}

func TestUnknownRoleHasNoPermissions(t *testing.T) {
	p := newPrincipal(1, "x", "superuser", "session", nil)
	if len(p.Permissions()) != 0 || p.Can(PermRead) {
		t.Fatal("unknown role was granted permissions")
	}
	if ValidRole("superuser") || !ValidRole(RoleViewer) {
		t.Error("ValidRole wrong")
	}
	if RolePermissions("superuser") != nil {
		t.Error("RolePermissions for an unknown role is not empty")
	}
}

func TestTokenScopesNeverExceedTheOwnersRole(t *testing.T) {
	p := newPrincipal(1, "o", RoleOperator, "token", []string{"read", "admin", "radio:secrets", "bogus"})
	if got := p.Permissions(); !slices.Equal(got, []string{"read"}) {
		t.Fatalf("operator token with admin scopes holds %v", got)
	}
}

func TestEmptyScopeListGrantsNothing(t *testing.T) {
	p := newPrincipal(1, "a", RoleAdmin, "token", []string{})
	if len(p.Permissions()) != 0 {
		t.Fatalf("token with no scopes holds %v", p.Permissions())
	}
}

func TestNilPrincipalCanDoNothing(t *testing.T) {
	var p *Principal
	if p.Can(PermRead) {
		t.Fatal("nil principal can read")
	}
}

func TestValidScope(t *testing.T) {
	if !ValidScope("radio:secrets") || ValidScope("root") || ValidScope("") {
		t.Fatal("ValidScope wrong")
	}
}

func TestPrincipalContext(t *testing.T) {
	if FromContext(context.Background()) != nil {
		t.Fatal("principal in empty context")
	}
	p := newPrincipal(1, "a", RoleViewer, "session", nil)
	if FromContext(WithPrincipal(context.Background(), p)) != p {
		t.Fatal("principal not round tripped")
	}
}

func TestNewAPITokenFormat(t *testing.T) {
	tok, prefix, hash := NewAPIToken()
	if !strings.HasPrefix(tok, TokenPrefix) || !strings.HasPrefix(tok, TokenPrefix+prefix) {
		t.Errorf("token %q prefix %q", tok, prefix)
	}
	if hash != HashSecret(tok) || strings.Contains(hash, tok) {
		t.Error("hash is not the digest of the token")
	}
	other, _, _ := NewAPIToken()
	if other == tok {
		t.Error("tokens repeat")
	}
	if len(HashSecret("x")) != 64 {
		t.Error("HashSecret is not hex sha256")
	}
}
