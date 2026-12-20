// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package api

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/vavallee/hoplight/internal/auth"
	"github.com/vavallee/hoplight/internal/events"
	"github.com/vavallee/hoplight/internal/store"
)

// mountMarkers registers the event-marker routes under /contacts/{key}.
// Markers are local annotations, so nothing is transmitted: reading needs
// read; writing needs network:diagnose (the operator role), the permission of
// the other actions that record what an operator did to a node.
func (s *Server) mountMarkers(r chi.Router) {
	r.Get("/markers", auth.Require(auth.PermRead, s.listMarkers))
	r.Post("/markers", auth.Require(auth.PermDiagnose, s.createMarker))
	r.Patch("/markers/{id}", auth.Require(auth.PermDiagnose, s.patchMarker))
	r.Delete("/markers/{id}", auth.Require(auth.PermDiagnose, s.deleteMarker))
}

type createMarkerReq struct {
	At       *time.Time      `json:"at"`
	Kind     string          `json:"kind"`
	Label    string          `json:"label"`
	Note     string          `json:"note"`
	Readings json.RawMessage `json:"readings"`
}

type patchMarkerReq struct {
	At    *time.Time `json:"at"`
	Kind  *string    `json:"kind"`
	Label *string    `json:"label"`
	Note  *string    `json:"note"`
}

// markerError maps validation failures to 400 and leaves the rest to
// radioError (not found, internal).
func (s *Server) markerError(w http.ResponseWriter, err error) {
	if errors.Is(err, store.ErrMarkerInvalid) {
		writeError(w, http.StatusBadRequest, strings.TrimPrefix(err.Error(), store.ErrMarkerInvalid.Error()+": "))
		return
	}
	s.radioError(w, err)
}

func timeParam(w http.ResponseWriter, r *http.Request, name string) (time.Time, bool) {
	v := r.URL.Query().Get(name)
	if v == "" {
		return time.Time{}, true
	}
	t, err := time.Parse(time.RFC3339, v)
	if err != nil {
		writeError(w, http.StatusBadRequest, name+" must be an RFC 3339 time, e.g. 2026-12-01T10:00:00Z")
		return time.Time{}, false
	}
	return t, true
}

func (s *Server) listMarkers(w http.ResponseWriter, r *http.Request) {
	k, ok := keyParam(w, r)
	if !ok {
		return
	}
	from, ok := timeParam(w, r, "from")
	if !ok {
		return
	}
	to, ok := timeParam(w, r, "to")
	if !ok {
		return
	}
	ms, err := s.store.ListMarkers(r.Context(), k, from, to)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, ms)
}

func (s *Server) createMarker(w http.ResponseWriter, r *http.Request) {
	k, ok := keyParam(w, r)
	if !ok {
		return
	}
	var req createMarkerReq
	if err := decode(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if _, err := s.store.ContactByKey(r.Context(), k); err != nil {
		s.radioError(w, err)
		return
	}
	m := store.Marker{PublicKey: k, At: time.Now().UTC(), Kind: req.Kind, Label: req.Label, Note: req.Note}
	if req.At != nil {
		m.At = *req.At
	}
	if string(req.Readings) != "null" {
		m.Readings = req.Readings
	}
	if uid := userID(r); uid != 0 {
		m.CreatedBy = &uid
	}
	created, err := s.store.CreateMarker(r.Context(), m)
	s.audit(r, "marker.create", k, map[string]any{"kind": req.Kind, "label": req.Label}, outcome(err))
	if err != nil {
		s.markerError(w, err)
		return
	}
	s.bus.Publish(events.MarkerCreated, *created)
	writeJSON(w, http.StatusCreated, created)
}

func (s *Server) patchMarker(w http.ResponseWriter, r *http.Request) {
	k, ok := keyParam(w, r)
	if !ok {
		return
	}
	id, err := idParam(r, "id")
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid marker id")
		return
	}
	var req patchMarkerReq
	if err := decode(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	if req.At == nil && req.Kind == nil && req.Label == nil && req.Note == nil {
		writeError(w, http.StatusBadRequest, "give at, kind, label or note to change")
		return
	}
	m, err := s.store.UpdateMarker(r.Context(), k, id, store.MarkerPatch{At: req.At, Kind: req.Kind, Label: req.Label, Note: req.Note})
	s.audit(r, "marker.update", k, map[string]any{"id": id, "changes": req}, outcome(err))
	if err != nil {
		s.markerError(w, err)
		return
	}
	s.bus.Publish(events.MarkerUpdated, *m)
	writeJSON(w, http.StatusOK, m)
}

func (s *Server) deleteMarker(w http.ResponseWriter, r *http.Request) {
	k, ok := keyParam(w, r)
	if !ok {
		return
	}
	id, err := idParam(r, "id")
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid marker id")
		return
	}
	m, err := s.store.MarkerByID(r.Context(), k, id)
	if err == nil {
		err = s.store.DeleteMarker(r.Context(), k, id)
	}
	s.audit(r, "marker.delete", k, map[string]any{"id": id}, outcome(err))
	if err != nil {
		s.radioError(w, err)
		return
	}
	s.bus.Publish(events.MarkerDeleted, *m)
	w.WriteHeader(http.StatusNoContent)
}
