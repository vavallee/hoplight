// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package api

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"

	"github.com/vavallee/hoplight/internal/auth"
	"github.com/vavallee/hoplight/internal/fanout"
	"github.com/vavallee/hoplight/internal/store"
)

// redacted replaces stored secrets in integration configs returned by the API.
const redacted = "********"

var secretFields = []string{"secret", "password"}

func (s *Server) mountIntegrations(r chi.Router) {
	if s.fanout == nil {
		return
	}
	r.Get("/integrations", auth.Require(auth.PermAdmin, s.listIntegrations))
	r.Get("/integrations/events", auth.Require(auth.PermAdmin, s.integrationEvents))
	r.Post("/integrations", auth.Require(auth.PermAdmin, s.createIntegration))
	r.Put("/integrations/{id}", auth.Require(auth.PermAdmin, s.updateIntegration))
	r.Delete("/integrations/{id}", auth.Require(auth.PermAdmin, s.deleteIntegration))
	r.Post("/integrations/{id}/test", auth.Require(auth.PermAdmin, s.testIntegration))
}

func redact(in store.Integration) store.Integration {
	var m map[string]any
	if json.Unmarshal(in.Config, &m) == nil {
		for _, f := range secretFields {
			if v, ok := m[f].(string); ok && v != "" {
				m[f] = redacted
			}
		}
		in.Config, _ = json.Marshal(m)
	}
	return in
}

// mergeSecrets keeps stored secret values when the client sends the
// redaction placeholder back.
func mergeSecrets(newCfg, oldCfg json.RawMessage) json.RawMessage {
	var n, o map[string]any
	if json.Unmarshal(newCfg, &n) != nil || json.Unmarshal(oldCfg, &o) != nil {
		return newCfg
	}
	for _, f := range secretFields {
		if v, ok := n[f].(string); ok && v == redacted {
			n[f] = o[f]
		}
	}
	b, _ := json.Marshal(n)
	return b
}

func (s *Server) listIntegrations(w http.ResponseWriter, r *http.Request) {
	ins, err := s.store.ListIntegrations(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	for i := range ins {
		ins[i] = redact(ins[i])
	}
	writeJSON(w, http.StatusOK, ins)
}

func (s *Server) integrationEvents(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"events": fanout.Selectors, "types": []string{"webhook", "apprise", "mqtt", "community"}})
}

type integrationReq struct {
	Type    string          `json:"type"`
	Name    string          `json:"name"`
	Enabled bool            `json:"enabled"`
	Config  json.RawMessage `json:"config"`
}

func (req *integrationReq) check() string {
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" || len(req.Name) > 80 {
		return "name must be 1-80 characters"
	}
	if len(req.Config) == 0 {
		return "config is required"
	}
	return ""
}

func (s *Server) createIntegration(w http.ResponseWriter, r *http.Request) {
	var req integrationReq
	if err := decode(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if msg := req.check(); msg != "" {
		writeError(w, http.StatusBadRequest, msg)
		return
	}
	if err := s.fanout.Validate(r.Context(), req.Type, req.Config); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	in, err := s.store.CreateIntegration(r.Context(), req.Type, req.Name, req.Enabled, req.Config)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.audit(r, "integration.create", strconv.FormatInt(in.ID, 10), map[string]string{"type": req.Type, "name": req.Name}, "ok")
	_ = s.fanout.Reload(r.Context())
	writeJSON(w, http.StatusCreated, redact(*in))
}

func (s *Server) updateIntegration(w http.ResponseWriter, r *http.Request) {
	id, err := idParam(r, "id")
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid id")
		return
	}
	old, err := s.store.IntegrationByID(r.Context(), id)
	if err != nil {
		s.radioError(w, err)
		return
	}
	var req integrationReq
	if err := decode(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if req.Type != "" && req.Type != old.Type {
		writeError(w, http.StatusBadRequest, "type cannot be changed")
		return
	}
	if msg := req.check(); msg != "" {
		writeError(w, http.StatusBadRequest, msg)
		return
	}
	cfg := mergeSecrets(req.Config, old.Config)
	if err := s.fanout.Validate(r.Context(), old.Type, cfg); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if err := s.store.UpdateIntegration(r.Context(), id, req.Name, req.Enabled, cfg); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.audit(r, "integration.update", strconv.FormatInt(id, 10), map[string]any{"name": req.Name, "enabled": req.Enabled}, "ok")
	_ = s.fanout.Reload(r.Context())
	in, _ := s.store.IntegrationByID(r.Context(), id)
	writeJSON(w, http.StatusOK, redact(*in))
}

func (s *Server) deleteIntegration(w http.ResponseWriter, r *http.Request) {
	id, err := idParam(r, "id")
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid id")
		return
	}
	if err := s.store.DeleteIntegration(r.Context(), id); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.audit(r, "integration.delete", strconv.FormatInt(id, 10), nil, "ok")
	_ = s.fanout.Reload(r.Context())
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) testIntegration(w http.ResponseWriter, r *http.Request) {
	id, err := idParam(r, "id")
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid id")
		return
	}
	in, err := s.store.IntegrationByID(r.Context(), id)
	if err != nil {
		s.radioError(w, err)
		return
	}
	err = s.fanout.Test(r.Context(), in.Type, in.Config)
	s.audit(r, "integration.test", strconv.FormatInt(id, 10), nil, outcome(err))
	if err != nil {
		_ = s.store.IntegrationResult(r.Context(), id, err.Error())
		writeJSON(w, http.StatusBadGateway, apiError{Error: err.Error(), Code: "delivery_failed"})
		return
	}
	_ = s.store.IntegrationResult(r.Context(), id, "")
	writeJSON(w, http.StatusOK, map[string]string{"status": "delivered"})
}
