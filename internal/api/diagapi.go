// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package api

import (
	"encoding/hex"
	"errors"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/vavallee/hoplight/internal/auth"
	"github.com/vavallee/hoplight/internal/diag"
	"github.com/vavallee/hoplight/internal/store"
)

func (s *Server) mountDiag(r chi.Router) {
	if s.diag == nil {
		return
	}
	r.Post("/diag/link-test", auth.Require(auth.PermDiagnose, s.startLinkTest))
	r.Post("/diag/repeat-trace", auth.Require(auth.PermDiagnose, s.startRepeatTrace))
	r.Get("/diag/runs", auth.Require(auth.PermRead, s.listDiagRuns))
	r.Get("/diag/runs/{id}", auth.Require(auth.PermRead, s.getDiagRun))
	r.Post("/diag/runs/{id}/cancel", auth.Require(auth.PermDiagnose, s.cancelDiagRun))
	r.Get("/diag/policy", auth.Require(auth.PermRead, s.diagPolicy))
	r.Get("/network/topology", auth.Require(auth.PermRead, s.topology))
}

func (s *Server) diagError(w http.ResponseWriter, err error) {
	var inv *diag.InvalidError
	switch {
	case errors.As(err, &inv):
		writeError(w, http.StatusBadRequest, inv.Msg)
	case errors.Is(err, diag.ErrBusy):
		writeError(w, http.StatusConflict, err.Error())
	default:
		s.radioError(w, err)
	}
}

func (s *Server) startLinkTest(w http.ResponseWriter, r *http.Request) {
	var p diag.LinkTestParams
	if err := decode(r, &p); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	// Login, CLI and clock sync act with the companion's admin rights on the
	// repeater; status and traces alone do not.
	if p.Login || !p.SkipCLI || !p.NoClockSync {
		if pr := auth.FromContext(r.Context()); pr == nil || !pr.Can(auth.PermRepeaterAdmin) {
			s.audit(r, "diag.link_test", p.Repeater, p, "denied")
			writeError(w, http.StatusForbidden, "login, CLI and clock-sync steps need the repeater:admin permission; set skip_cli and no_clock_sync and leave login off")
			return
		}
	}
	uid := userID(r)
	id, err := s.diag.StartLinkTest(p, &uid)
	s.audit(r, "diag.link_test", p.Repeater, p, outcome(err))
	if err != nil {
		s.diagError(w, err)
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]int64{"id": id})
}

func (s *Server) startRepeatTrace(w http.ResponseWriter, r *http.Request) {
	var p diag.RepeatTraceParams
	if err := decode(r, &p); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	uid := userID(r)
	id, err := s.diag.StartRepeatTrace(p, &uid)
	s.audit(r, "diag.repeat_trace", "", p, outcome(err))
	if err != nil {
		s.diagError(w, err)
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]int64{"id": id})
}

func (s *Server) listDiagRuns(w http.ResponseWriter, r *http.Request) {
	limit := queryInt(r, "limit", 50)
	var runs []store.DiagRun
	var err error
	if rep := strings.TrimSpace(r.URL.Query().Get("repeater")); rep != "" {
		if b, err := hex.DecodeString(rep); err != nil || len(b) != 32 {
			writeError(w, http.StatusBadRequest, "repeater must be a full public key (64 hex characters)")
			return
		}
		runs, err = s.store.ListDiagRunsFor(r.Context(), rep, limit)
	} else {
		runs, err = s.store.ListDiagRuns(r.Context(), limit)
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, runs)
}

func (s *Server) getDiagRun(w http.ResponseWriter, r *http.Request) {
	id, err := idParam(r, "id")
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid run id")
		return
	}
	run, err := s.store.DiagRunByID(r.Context(), id)
	if err != nil {
		s.radioError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, run)
}

func (s *Server) cancelDiagRun(w http.ResponseWriter, r *http.Request) {
	id, err := idParam(r, "id")
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid run id")
		return
	}
	run, err := s.store.DiagRunByID(r.Context(), id)
	if err != nil {
		s.radioError(w, err)
		return
	}
	if p := auth.FromContext(r.Context()); !p.Can(auth.PermAdmin) && (run.UserID == nil || *run.UserID != p.UserID) {
		writeError(w, http.StatusForbidden, "only the user who started a run, or an admin, can cancel it")
		return
	}
	if !s.diag.Cancel(id) {
		writeError(w, http.StatusConflict, "run is not in progress")
		return
	}
	s.audit(r, "diag.cancel", chi.URLParam(r, "id"), nil, "ok")
	w.WriteHeader(http.StatusAccepted)
}

func (s *Server) diagPolicy(w http.ResponseWriter, _ *http.Request) {
	cmds := make([]string, 0, len(diag.AllowedCLI))
	for c := range diag.AllowedCLI {
		cmds = append(cmds, c)
	}
	sort.Strings(cmds)
	writeJSON(w, http.StatusOK, map[string]any{
		"min_spacing_secs": int(s.diag.MinSpacing().Seconds()),
		"max_traces":       diag.MaxTraces,
		"allowed_cli":      cmds,
		"running_id":       s.diag.Running(),
	})
}

func (s *Server) topology(w http.ResponseWriter, r *http.Request) {
	st := s.radio.State()
	key, name := "", ""
	if st.Self != nil {
		key, name = st.Self.PublicKeyHex, st.Self.Name
	}
	t, err := diag.BuildTopology(r.Context(), s.store, s.radio.Resolver(r.Context()), key, name, sinceParam(r, 24*time.Hour))
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, t)
}
