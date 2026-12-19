// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package api

import (
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/vavallee/hoplight/internal/auth"
	"github.com/vavallee/hoplight/internal/store"
)

func (s *Server) mountAuth(r chi.Router) {
	r.Get("/auth/config", s.authConfig)
	r.Post("/auth/login", s.login)
	r.Post("/auth/logout", s.logout)
	r.Get("/auth/me", auth.Require(auth.PermRead, s.me))
	r.Post("/auth/password", auth.Require(auth.PermRead, s.changePassword))

	r.Get("/tokens", auth.Require(auth.PermRead, s.listMyTokens))
	r.Post("/tokens", auth.Require(auth.PermRead, s.createToken))
	r.Delete("/tokens/{id}", auth.Require(auth.PermRead, s.revokeToken))
}

// authConfig tells the login page which methods to offer. Public.
func (s *Server) authConfig(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"mode":  s.auth.Mode(),
		"oidc":  s.auth.OIDCEnabled(),
		"local": s.cfg.Auth.LocalEnabled(),
	})
}

type loginReq struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

func (s *Server) login(w http.ResponseWriter, r *http.Request) {
	var req loginReq
	if err := decode(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	// Login is reachable without a session, so it carries no CSRF token;
	// require same-origin to stop login-CSRF.
	if o := r.Header.Get("Origin"); o != "" && !strings.EqualFold(o, s.cfg.BaseURL.Scheme+"://"+s.cfg.BaseURL.Host) {
		writeError(w, http.StatusForbidden, "cross-origin login rejected")
		return
	}
	u, err := s.auth.LocalLogin(w, r, strings.TrimSpace(req.Username), req.Password)
	if err != nil {
		code := http.StatusUnauthorized
		if errors.Is(err, auth.ErrRateLimited) {
			code = http.StatusTooManyRequests
		}
		_ = s.store.Audit(r.Context(), store.AuditEntry{Actor: req.Username[:min(len(req.Username), 64)], Action: "auth.login", Detail: []byte(`{"method":"local"}`), IP: s.auth.ClientIP(r).String(), Outcome: "denied"})
		writeError(w, code, err.Error())
		return
	}
	uid := u.ID
	_ = s.store.Audit(r.Context(), store.AuditEntry{UserID: &uid, Actor: u.Username, Action: "auth.login", Detail: []byte(`{"method":"local"}`), IP: s.auth.ClientIP(r).String()})
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) logout(w http.ResponseWriter, r *http.Request) {
	s.auth.EndSession(w, r)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true, "idp_logout_url": s.auth.OIDCLogoutURL()})
}

type meResp struct {
	User        *store.User `json:"user"`
	Via         string      `json:"via"`
	Permissions []string    `json:"permissions"`
	CSRFToken   string      `json:"csrf_token,omitempty"`
	Map         mapResp     `json:"map"`
}

// mapResp tells the UI which raster tiles to draw.
type mapResp struct {
	TileURL     string `json:"tile_url"`
	Attribution string `json:"attribution"`
}

func (s *Server) me(w http.ResponseWriter, r *http.Request) {
	p := auth.FromContext(r.Context())
	u, err := s.store.UserByID(r.Context(), p.UserID)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "account no longer exists")
		return
	}
	resp := meResp{User: u, Via: p.Via, Permissions: p.Permissions(), Map: mapResp{TileURL: s.cfg.Map.TileURL, Attribution: s.cfg.Map.Attribution}}
	if p.Via == "session" {
		resp.CSRFToken = s.auth.CSRFToken(r)
	}
	writeJSON(w, http.StatusOK, resp)
}

type pwReq struct {
	Current string `json:"current"`
	New     string `json:"new"`
}

func (s *Server) changePassword(w http.ResponseWriter, r *http.Request) {
	p := auth.FromContext(r.Context())
	if p.Via == "token" {
		writeError(w, http.StatusForbidden, "passwords cannot be changed with an API token")
		return
	}
	var req pwReq
	if err := decode(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	u, err := s.store.UserByID(r.Context(), p.UserID)
	if err != nil || u.Source != "local" {
		writeError(w, http.StatusBadRequest, "only local accounts have a password")
		return
	}
	if !auth.VerifyPassword(u.PasswordHash, req.Current) {
		s.audit(r, "auth.password_change", u.Username, nil, "denied")
		writeError(w, http.StatusForbidden, "current password is incorrect")
		return
	}
	hash, err := auth.HashPassword(req.New)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := s.store.SetPassword(r.Context(), u.ID, hash); err != nil {
		writeError(w, http.StatusInternalServerError, "could not update password")
		return
	}
	s.audit(r, "auth.password_change", u.Username, nil, "ok")
	// All sessions were revoked, including this one; start a fresh one.
	_ = s.auth.StartSession(w, r, u)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func (s *Server) listMyTokens(w http.ResponseWriter, r *http.Request) {
	p := auth.FromContext(r.Context())
	uid := p.UserID
	if r.URL.Query().Get("all") == "1" && p.Can(auth.PermAdmin) {
		uid = 0
	}
	toks, err := s.store.ListAPITokens(r.Context(), uid)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if toks == nil {
		toks = []store.APIToken{}
	}
	writeJSON(w, http.StatusOK, toks)
}

type createTokenReq struct {
	Name          string   `json:"name"`
	Scopes        []string `json:"scopes"`
	ExpiresInDays int      `json:"expires_in_days"`
}

func (s *Server) createToken(w http.ResponseWriter, r *http.Request) {
	p := auth.FromContext(r.Context())
	if p.Via == "token" {
		writeError(w, http.StatusForbidden, "API tokens cannot mint other tokens")
		return
	}
	var req createTokenReq
	if err := decode(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" || len(req.Name) > 64 {
		writeError(w, http.StatusBadRequest, "name is required (max 64 characters)")
		return
	}
	if len(req.Scopes) == 0 {
		writeError(w, http.StatusBadRequest, "at least one scope is required")
		return
	}
	for _, sc := range req.Scopes {
		if !auth.ValidScope(sc) {
			writeError(w, http.StatusBadRequest, "unknown scope: "+sc)
			return
		}
		if !p.Can(auth.Permission(sc)) {
			writeError(w, http.StatusForbidden, "you cannot grant a scope you do not hold: "+sc)
			return
		}
	}
	if req.ExpiresInDays < 0 || req.ExpiresInDays > 3650 {
		writeError(w, http.StatusBadRequest, "expires_in_days must be 0 (never) to 3650")
		return
	}
	var exp int64
	if req.ExpiresInDays > 0 {
		exp = time.Now().Add(time.Duration(req.ExpiresInDays) * 24 * time.Hour).Unix()
	}
	tok, prefix, hash := auth.NewAPIToken()
	id, err := s.store.CreateAPIToken(r.Context(), store.APIToken{UserID: p.UserID, Name: req.Name, Prefix: prefix, Hash: hash, Scopes: req.Scopes, ExpiresAt: exp})
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.audit(r, "token.create", req.Name, map[string]any{"id": id, "scopes": req.Scopes, "expires_at": exp}, "ok")
	writeJSON(w, http.StatusCreated, map[string]any{"id": id, "token": tok, "prefix": prefix, "scopes": req.Scopes, "expires_at": exp})
}

func (s *Server) revokeToken(w http.ResponseWriter, r *http.Request) {
	p := auth.FromContext(r.Context())
	id, err := idParam(r, "id")
	if err != nil {
		writeError(w, http.StatusBadRequest, "bad id")
		return
	}
	t, err := s.store.APITokenByID(r.Context(), id)
	if err != nil {
		writeError(w, http.StatusNotFound, "token not found")
		return
	}
	if t.UserID != p.UserID && !p.Can(auth.PermAdmin) {
		writeError(w, http.StatusNotFound, "token not found")
		return
	}
	if err := s.store.RevokeAPIToken(r.Context(), id); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.audit(r, "token.revoke", t.Name, map[string]any{"id": id, "owner": t.Username}, "ok")
	w.WriteHeader(http.StatusNoContent)
}
