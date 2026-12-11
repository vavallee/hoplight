// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

// Package auth implements authentication (OIDC, local passwords, forward-auth
// proxy headers, API tokens), sessions, CSRF protection and role-based
// authorization.
package auth

import (
	"context"
	"slices"
	"sort"
)

// Permission is a capability checked by API handlers. API token scopes use
// the same strings.
type Permission string

// Permissions, from least to most privileged.
const (
	// PermRead allows reading mesh state, messages, packets and stats.
	PermRead Permission = "read"
	// PermMessagesSend allows sending direct and channel messages.
	PermMessagesSend Permission = "messages:send"
	// PermDiagnose allows actions that transmit for troubleshooting:
	// traces, path discovery, status/telemetry requests, adverts.
	PermDiagnose Permission = "network:diagnose"
	// PermRepeaterAdmin allows logging in to repeaters/room servers and
	// running remote CLI commands on them.
	PermRepeaterAdmin Permission = "repeater:admin"
	// PermRadioConfig allows changing the companion radio's configuration,
	// contacts and channels, and rebooting it.
	PermRadioConfig Permission = "radio:config"
	// PermSecrets allows exporting/importing the radio private key and
	// revealing channel secrets.
	PermSecrets Permission = "radio:secrets"
	// PermAdmin allows managing users, tokens, integrations, settings and
	// reading the audit log.
	PermAdmin Permission = "admin"
)

// AllPermissions lists every permission in privilege order.
var AllPermissions = []Permission{PermRead, PermMessagesSend, PermDiagnose, PermRepeaterAdmin, PermRadioConfig, PermSecrets, PermAdmin}

// Roles.
const (
	RoleViewer   = "viewer"
	RoleOperator = "operator"
	RoleAdmin    = "admin"
)

var rolePerms = map[string][]Permission{
	RoleViewer:   {PermRead},
	RoleOperator: {PermRead, PermMessagesSend, PermDiagnose},
	RoleAdmin:    AllPermissions,
}

// RolePermissions returns the permissions granted by a role.
func RolePermissions(role string) []Permission { return rolePerms[role] }

// ValidRole reports whether r is a known role.
func ValidRole(r string) bool { _, ok := rolePerms[r]; return ok }

// ValidScope reports whether s is a known permission string.
func ValidScope(s string) bool { return slices.Contains(AllPermissions, Permission(s)) }

// Principal is the authenticated caller of a request.
type Principal struct {
	UserID   int64
	Username string
	Role     string
	// Via is "session", "token" or "proxy".
	Via     string
	TokenID int64
	// SessionHash identifies the browser session behind a "session" caller.
	SessionHash string
	perms       map[Permission]bool
}

func newPrincipal(userID int64, username, role, via string, scopes []string) *Principal {
	p := &Principal{UserID: userID, Username: username, Role: role, Via: via, perms: map[Permission]bool{}}
	for _, perm := range rolePerms[role] {
		p.perms[perm] = true
	}
	if scopes != nil {
		// A token never exceeds its owner's current role: intersect.
		allowed := map[Permission]bool{}
		for _, s := range scopes {
			if p.perms[Permission(s)] {
				allowed[Permission(s)] = true
			}
		}
		p.perms = allowed
	}
	return p
}

// Can reports whether the principal holds perm.
func (p *Principal) Can(perm Permission) bool { return p != nil && p.perms[perm] }

// Permissions lists the principal's permissions, sorted.
func (p *Principal) Permissions() []string {
	out := make([]string, 0, len(p.perms))
	for k := range p.perms {
		out = append(out, string(k))
	}
	sort.Strings(out)
	return out
}

type ctxKey struct{}

// WithPrincipal stores p in ctx.
func WithPrincipal(ctx context.Context, p *Principal) context.Context {
	return context.WithValue(ctx, ctxKey{}, p)
}

// FromContext returns the request principal or nil.
func FromContext(ctx context.Context) *Principal {
	p, _ := ctx.Value(ctxKey{}).(*Principal)
	return p
}
