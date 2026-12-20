// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package auth

import (
	"context"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/coreos/go-oidc/v3/oidc"
	"golang.org/x/oauth2"

	"github.com/vavallee/hoplight/internal/config"
	"github.com/vavallee/hoplight/internal/store"
)

type oidcProvider struct {
	cfg *config.Config

	mu       sync.Mutex
	provider *oidc.Provider
	verifier *oidc.IDTokenVerifier
	oauth    *oauth2.Config
	endSess  string
}

// oidcStatePurpose separates the state cookie from other sealed values.
const oidcStatePurpose = "oidc-state"

func (o *oidcProvider) init(ctx context.Context) error {
	o.mu.Lock()
	defer o.mu.Unlock()
	if o.provider != nil {
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	p, err := oidc.NewProvider(ctx, o.cfg.Auth.OIDCIssuer)
	if err != nil {
		return fmt.Errorf("OIDC discovery for %s failed: %w", o.cfg.Auth.OIDCIssuer, err)
	}
	var extra struct {
		EndSession string `json:"end_session_endpoint"`
	}
	_ = p.Claims(&extra)
	o.provider = p
	o.endSess = extra.EndSession
	o.verifier = p.Verifier(&oidc.Config{ClientID: o.cfg.Auth.OIDCClientID})
	scopes := o.cfg.Auth.OIDCScopes
	hasOpenID := false
	for _, s := range scopes {
		if s == oidc.ScopeOpenID {
			hasOpenID = true
		}
	}
	if !hasOpenID {
		scopes = append([]string{oidc.ScopeOpenID}, scopes...)
	}
	o.oauth = &oauth2.Config{
		ClientID:     o.cfg.Auth.OIDCClientID,
		ClientSecret: o.cfg.Auth.OIDCClientSecret,
		Endpoint:     p.Endpoint(),
		RedirectURL:  o.cfg.BaseURL.String() + "/auth/oidc/callback",
		Scopes:       scopes,
	}
	return nil
}

// oidcState is kept in an encrypted, short-lived cookie between the redirect
// to the IdP and the callback: no server-side state, nothing to clean up.
type oidcState struct {
	State    string `json:"s"`
	Nonce    string `json:"n"`
	Verifier string `json:"v"`
	Return   string `json:"r"`
	Exp      int64  `json:"e"`
}

// OIDCLogin redirects the browser to the IdP.
func (s *Service) OIDCLogin(w http.ResponseWriter, r *http.Request) {
	if s.oidc == nil {
		writeErr(w, http.StatusNotFound, "OIDC is not enabled")
		return
	}
	if err := s.oidc.init(r.Context()); err != nil {
		s.log.Error("oidc init", "err", err)
		writeErr(w, http.StatusBadGateway, "identity provider unavailable")
		return
	}
	st := oidcState{
		State: randomString(20), Nonce: randomString(20), Verifier: oauth2.GenerateVerifier(),
		Return: safeReturn(r.URL.Query().Get("return")), Exp: time.Now().Add(10 * time.Minute).Unix(),
	}
	raw, _ := json.Marshal(st)
	http.SetCookie(w, &http.Cookie{
		Name: s.oidcCookieName(), Value: base64.RawURLEncoding.EncodeToString(s.store.Box.SealFor(oidcStatePurpose, raw)),
		Path: "/", HttpOnly: true, Secure: s.cfg.Auth.CookieSecure, SameSite: http.SameSiteLaxMode, MaxAge: 600,
	})
	authURL := s.oidc.oauth.AuthCodeURL(st.State, oidc.Nonce(st.Nonce), oauth2.S256ChallengeOption(st.Verifier))
	http.Redirect(w, r, authURL, http.StatusFound)
}

// safeReturn only allows same-site relative paths, preventing open redirects.
// Browsers drop tabs and newlines before parsing a URL and read a backslash as
// a slash, so any of those can turn a path into another host.
func safeReturn(p string) string {
	if !strings.HasPrefix(p, "/") || strings.HasPrefix(p, "//") || strings.ContainsRune(p, '\\') ||
		strings.IndexFunc(p, func(r rune) bool { return r < 0x20 || r == 0x7f }) >= 0 {
		return "/"
	}
	return p
}

// OIDCCallback completes the authorization-code flow.
func (s *Service) OIDCCallback(w http.ResponseWriter, r *http.Request) {
	fail := func(_ int, msg string, err error) {
		s.log.Warn("oidc callback failed", "reason", msg, "err", err, "ip", s.ClientIP(r).String())
		//nolint:gosec // G710: the target is the fixed local path /login; msg is a query-escaped constant message
		http.Redirect(w, r, "/login?error="+urlQueryEscape(msg), http.StatusFound)
	}
	if s.oidc == nil {
		writeErr(w, http.StatusNotFound, "OIDC is not enabled")
		return
	}
	if err := s.oidc.init(r.Context()); err != nil {
		fail(http.StatusBadGateway, "identity provider unavailable", err)
		return
	}
	c, err := r.Cookie(s.oidcCookieName())
	http.SetCookie(w, &http.Cookie{Name: s.oidcCookieName(), Value: "", Path: "/", MaxAge: -1, HttpOnly: true, Secure: s.cfg.Auth.CookieSecure, SameSite: http.SameSiteLaxMode})
	if err != nil {
		fail(http.StatusBadRequest, "login session expired, try again", err)
		return
	}
	sealed, err := base64.RawURLEncoding.DecodeString(c.Value)
	if err != nil {
		fail(http.StatusBadRequest, "login session invalid", err)
		return
	}
	raw, err := s.store.Box.OpenFor(oidcStatePurpose, sealed)
	if err != nil {
		fail(http.StatusBadRequest, "login session invalid", err)
		return
	}
	var st oidcState
	if err := json.Unmarshal(raw, &st); err != nil || st.Exp < time.Now().Unix() {
		fail(http.StatusBadRequest, "login session expired, try again", err)
		return
	}
	if e := r.URL.Query().Get("error"); e != "" {
		fail(http.StatusUnauthorized, "identity provider returned: "+e, nil)
		return
	}
	if subtle.ConstantTimeCompare([]byte(r.URL.Query().Get("state")), []byte(st.State)) != 1 {
		fail(http.StatusBadRequest, "state mismatch", nil)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 20*time.Second)
	defer cancel()
	tok, err := s.oidc.oauth.Exchange(ctx, r.URL.Query().Get("code"), oauth2.VerifierOption(st.Verifier))
	if err != nil {
		fail(http.StatusUnauthorized, "code exchange failed", err)
		return
	}
	rawID, ok := tok.Extra("id_token").(string)
	if !ok {
		fail(http.StatusUnauthorized, "no id_token in response", nil)
		return
	}
	idt, err := s.oidc.verifier.Verify(ctx, rawID)
	if err != nil {
		fail(http.StatusUnauthorized, "id_token verification failed", err)
		return
	}
	if subtle.ConstantTimeCompare([]byte(idt.Nonce), []byte(st.Nonce)) != 1 {
		fail(http.StatusUnauthorized, "nonce mismatch", nil)
		return
	}
	claims := map[string]any{}
	if err := idt.Claims(&claims); err != nil {
		fail(http.StatusUnauthorized, "bad claims", err)
		return
	}
	// Groups may live only in userinfo (Authentik includes them in the ID
	// token when the 'groups' scope mapping is attached, but not always).
	groups := claimStrings(claims[s.cfg.Auth.OIDCGroupsClaim])
	if groups == nil {
		if ui, err := s.oidc.provider.UserInfo(ctx, oauth2.StaticTokenSource(tok)); err == nil {
			uic := map[string]any{}
			if ui.Claims(&uic) == nil {
				groups = claimStrings(uic[s.cfg.Auth.OIDCGroupsClaim])
				for _, k := range []string{"preferred_username", "email", "name"} {
					if _, ok := claims[k]; !ok {
						claims[k] = uic[k]
					}
				}
			}
		}
	}
	role := s.roleForGroups(groups)
	if role == "" {
		fail(http.StatusForbidden, "your account is not in a group mapped to a HopLight role", nil)
		return
	}
	username := firstString(claims, "preferred_username", "email", "sub")
	u, err := s.store.UpsertExternalUser(r.Context(), store.User{
		Username: username, Email: firstString(claims, "email"), DisplayName: firstString(claims, "name"),
		Source: "oidc", OIDCIssuer: idt.Issuer, OIDCSubject: idt.Subject, Role: role,
	})
	if err != nil {
		fail(http.StatusInternalServerError, "could not create account", err)
		return
	}
	if u.Disabled {
		fail(http.StatusForbidden, "account disabled", nil)
		return
	}
	if err := s.StartSession(w, r, u); err != nil {
		fail(http.StatusInternalServerError, "could not start session", err)
		return
	}
	uid := u.ID
	_ = s.store.Audit(r.Context(), store.AuditEntry{UserID: &uid, Actor: u.Username, Action: "auth.login", Detail: mustJSON(map[string]any{"method": "oidc", "role": role}), IP: s.ClientIP(r).String()})
	http.Redirect(w, r, st.Return, http.StatusFound)
}

// OIDCLogoutURL returns the IdP end-session URL, if the provider has one.
func (s *Service) OIDCLogoutURL() string {
	if s.oidc == nil {
		return ""
	}
	s.oidc.mu.Lock()
	defer s.oidc.mu.Unlock()
	if s.oidc.endSess == "" {
		return ""
	}
	return s.oidc.endSess + "?post_logout_redirect_uri=" + urlQueryEscape(s.cfg.BaseURL.String()+"/login")
}

func claimStrings(v any) []string {
	switch t := v.(type) {
	case []any:
		out := make([]string, 0, len(t))
		for _, x := range t {
			if s, ok := x.(string); ok {
				out = append(out, s)
			}
		}
		return out
	case string:
		return splitGroups(t)
	}
	return nil
}

func firstString(m map[string]any, keys ...string) string {
	for _, k := range keys {
		if s, ok := m[k].(string); ok && s != "" {
			return s
		}
	}
	return ""
}

func mustJSON(v any) json.RawMessage {
	b, _ := json.Marshal(v)
	return b
}

func urlQueryEscape(s string) string { return url.QueryEscape(s) }
