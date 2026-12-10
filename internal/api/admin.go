// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package api

import (
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"

	"github.com/vavallee/hoplight/internal/auth"
	"github.com/vavallee/hoplight/internal/store"
)

func (s *Server) mountAdmin(r chi.Router) {
	r.Get("/admin/users", auth.Require(auth.PermAdmin, s.listUsers))
	r.Post("/admin/users", auth.Require(auth.PermAdmin, s.createUser))
	r.Patch("/admin/users/{id}", auth.Require(auth.PermAdmin, s.updateUser))
	r.Delete("/admin/users/{id}", auth.Require(auth.PermAdmin, s.deleteUser))
	r.Get("/admin/audit", auth.Require(auth.PermAdmin, s.listAudit))
}

func (s *Server) listUsers(w http.ResponseWriter, r *http.Request) {
	us, err := s.store.ListUsers(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if us == nil {
		us = []store.User{}
	}
	writeJSON(w, http.StatusOK, us)
}

type createUserReq struct {
	Username string `json:"username"`
	Password string `json:"password"`
	Role     string `json:"role"`
}

func (s *Server) createUser(w http.ResponseWriter, r *http.Request) {
	if !s.cfg.Auth.LocalEnabled() {
		writeError(w, http.StatusBadRequest, "local accounts are disabled in this auth mode; manage users at your identity provider")
		return
	}
	var req createUserReq
	if err := decode(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	req.Username = strings.TrimSpace(req.Username)
	if req.Username == "" || len(req.Username) > 64 || strings.ContainsAny(req.Username, " \t\r\n") {
		writeError(w, http.StatusBadRequest, "username must be 1-64 characters without whitespace")
		return
	}
	if !auth.ValidRole(req.Role) {
		writeError(w, http.StatusBadRequest, "role must be admin, operator or viewer")
		return
	}
	if _, err := s.store.UserByUsername(r.Context(), req.Username); err == nil {
		writeError(w, http.StatusConflict, "username already exists")
		return
	}
	hash, err := auth.HashPassword(req.Password)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	u, err := s.store.UpsertLocalUser(r.Context(), req.Username, hash, req.Role)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.audit(r, "user.create", u.Username, map[string]any{"role": u.Role}, "ok")
	writeJSON(w, http.StatusCreated, u)
}

type updateUserReq struct {
	Role     *string `json:"role"`
	Disabled *bool   `json:"disabled"`
	Password *string `json:"password"`
}

func (s *Server) updateUser(w http.ResponseWriter, r *http.Request) {
	id, err := idParam(r, "id")
	if err != nil {
		writeError(w, http.StatusBadRequest, "bad id")
		return
	}
	var req updateUserReq
	if err := decode(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	u, err := s.store.UserByID(r.Context(), id)
	if err != nil {
		writeError(w, http.StatusNotFound, "user not found")
		return
	}
	if req.Role != nil && !auth.ValidRole(*req.Role) {
		writeError(w, http.StatusBadRequest, "role must be admin, operator or viewer")
		return
	}
	demoting := (req.Role != nil && *req.Role != auth.RoleAdmin) || (req.Disabled != nil && *req.Disabled)
	if u.Role == auth.RoleAdmin && demoting {
		n, err := s.store.CountAdmins(r.Context())
		if err == nil && n <= 1 {
			writeError(w, http.StatusConflict, "cannot remove the last enabled admin")
			return
		}
	}
	if req.Role != nil && u.Source != "local" {
		// External roles are re-derived from IdP groups at each login.
		writeError(w, http.StatusBadRequest, "roles of "+u.Source+" users come from identity-provider groups")
		return
	}
	if err := s.store.UpdateUser(r.Context(), id, req.Role, req.Disabled); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if req.Password != nil {
		if u.Source != "local" {
			writeError(w, http.StatusBadRequest, "only local accounts have a password")
			return
		}
		hash, err := auth.HashPassword(*req.Password)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		if err := s.store.SetPassword(r.Context(), id, hash); err != nil {
			writeError(w, http.StatusInternalServerError, err.Error())
			return
		}
	}
	s.audit(r, "user.update", u.Username, map[string]any{"role": req.Role, "disabled": req.Disabled, "password_reset": req.Password != nil}, "ok")
	nu, _ := s.store.UserByID(r.Context(), id)
	writeJSON(w, http.StatusOK, nu)
}

func (s *Server) deleteUser(w http.ResponseWriter, r *http.Request) {
	id, err := idParam(r, "id")
	if err != nil {
		writeError(w, http.StatusBadRequest, "bad id")
		return
	}
	p := auth.FromContext(r.Context())
	if id == p.UserID {
		writeError(w, http.StatusConflict, "you cannot delete your own account")
		return
	}
	u, err := s.store.UserByID(r.Context(), id)
	if err != nil {
		writeError(w, http.StatusNotFound, "user not found")
		return
	}
	if u.Role == auth.RoleAdmin {
		if n, err := s.store.CountAdmins(r.Context()); err == nil && n <= 1 {
			writeError(w, http.StatusConflict, "cannot delete the last enabled admin")
			return
		}
	}
	if err := s.store.DeleteUser(r.Context(), id); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.audit(r, "user.delete", u.Username, nil, "ok")
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) listAudit(w http.ResponseWriter, r *http.Request) {
	es, err := s.store.ListAudit(r.Context(), queryInt64(r, "before", 0), queryInt(r, "limit", 100), r.URL.Query().Get("action"))
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if es == nil {
		es = []store.AuditEntry{}
	}
	writeJSON(w, http.StatusOK, es)
}
