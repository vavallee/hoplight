// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

// Package api is HopLight's HTTP layer: the versioned REST API under
// /api/v1, the WebSocket event stream, authentication endpoints, metrics and
// the embedded web UI.
package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"runtime/debug"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/vavallee/hoplight/internal/auth"
	"github.com/vavallee/hoplight/internal/config"
	"github.com/vavallee/hoplight/internal/diag"
	"github.com/vavallee/hoplight/internal/events"
	"github.com/vavallee/hoplight/internal/fanout"
	"github.com/vavallee/hoplight/internal/store"
)

// Version metadata, set from main.
var (
	Version = "dev"
	Commit  = "unknown"
)

// Server holds handler dependencies.
type Server struct {
	cfg    *config.Config
	log    *slog.Logger
	store  *store.Store
	auth   *auth.Service
	bus    *events.Bus
	radio  RadioAPI
	diag   *diag.Manager
	fanout *fanout.Manager
	extra  []func(chi.Router) // optional route mounts (integrations)

	sockets socketCount
}

// Deps bundles constructor arguments.
type Deps struct {
	Config *config.Config
	Log    *slog.Logger
	Store  *store.Store
	Auth   *auth.Service
	Bus    *events.Bus
	Radio  RadioAPI
	Diag   *diag.Manager
	Fanout *fanout.Manager
	Mounts []func(chi.Router)
}

// New builds the server.
func New(d Deps) *Server {
	return &Server{cfg: d.Config, log: d.Log, store: d.Store, auth: d.Auth, bus: d.Bus, radio: d.Radio, diag: d.Diag, fanout: d.Fanout, extra: d.Mounts}
}

// Handler returns the root HTTP handler.
func (s *Server) Handler(ui http.Handler, metrics http.Handler) http.Handler {
	r := chi.NewRouter()
	r.Use(s.recoverer, securityHeaders(s.cfg.Map), s.accessLog)

	r.Get("/healthz", s.healthz)
	r.Get("/readyz", s.readyz)

	r.Group(func(r chi.Router) {
		r.Use(s.auth.Middleware)
		r.Use(maxBody(1 << 20))

		r.Get("/auth/oidc/login", s.auth.OIDCLogin)
		r.Get("/auth/oidc/callback", s.auth.OIDCCallback)

		r.Route("/api/v1", func(r chi.Router) {
			r.Use(noStore)
			r.Get("/", s.apiIndex)
			r.Get("/openapi.yaml", s.openapi)
			s.mountAuth(r)
			s.mountAdmin(r)
			s.mountMesh(r)
			s.mountDiag(r)
			s.mountIntegrations(r)
			for _, m := range s.extra {
				m(r)
			}
			r.Get("/ws", auth.Require(auth.PermRead, s.websocket))
			r.NotFound(func(w http.ResponseWriter, _ *http.Request) { writeError(w, http.StatusNotFound, "no such endpoint") })
		})
		if metrics != nil {
			r.Get("/metrics", auth.Require(auth.PermRead, metrics.ServeHTTP))
		}
		r.Handle("/*", ui)
	})
	return r
}

func (s *Server) healthz(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

// readyz is ready when the database answers. Radio connectivity is reported
// but does not fail readiness: the UI must stay reachable to diagnose a
// disconnected radio.
func (s *Server) readyz(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	if err := s.store.DB.PingContext(ctx); err != nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"status": "db unavailable"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"status": "ready", "radio": s.radio.State().State})
}

func (s *Server) apiIndex(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"name": "HopLight", "version": Version, "commit": Commit, "openapi": "/api/v1/openapi.yaml"})
}

// --- middleware --------------------------------------------------------------

func securityHeaders(m config.MapConfig) func(http.Handler) http.Handler {
	csp := contentSecurityPolicy(m.TileOrigin())
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			h := w.Header()
			h.Set("Content-Security-Policy", csp)
			h.Set("X-Content-Type-Options", "nosniff")
			h.Set("X-Frame-Options", "DENY")
			h.Set("Referrer-Policy", "same-origin")
			h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=(self), usb=(), serial=()")
			h.Set("Cross-Origin-Opener-Policy", "same-origin")
			h.Set("Cross-Origin-Resource-Policy", "same-origin")
			if r.TLS != nil || strings.EqualFold(r.Header.Get("X-Forwarded-Proto"), "https") {
				h.Set("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
			}
			next.ServeHTTP(w, r)
		})
	}
}

// contentSecurityPolicy admits the map tile server as the only third-party
// origin.
func contentSecurityPolicy(tileOrigin string) string {
	return "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: " + tileOrigin + "; connect-src 'self' " + tileOrigin + "; worker-src 'self' blob:; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'"
}

func noStore(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		next.ServeHTTP(w, r)
	})
}

func maxBody(n int64) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Body != nil {
				r.Body = http.MaxBytesReader(w, r.Body, n)
			}
			next.ServeHTTP(w, r)
		})
	}
}

type statusWriter struct {
	http.ResponseWriter
	code int
}

func (w *statusWriter) WriteHeader(c int) { w.code = c; w.ResponseWriter.WriteHeader(c) }

// Unwrap lets http.ResponseController reach the underlying writer
// (WebSocket hijack, flush).
func (w *statusWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func (s *Server) accessLog(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		sw := &statusWriter{ResponseWriter: w, code: 200}
		next.ServeHTTP(sw, r)
		if r.URL.Path == "/healthz" || r.URL.Path == "/readyz" || strings.HasPrefix(r.URL.Path, "/assets/") {
			return
		}
		lvl := slog.LevelDebug
		if sw.code >= 500 {
			lvl = slog.LevelError
		} else if sw.code >= 400 {
			lvl = slog.LevelInfo
		}
		// Query strings are not logged: they can carry OIDC codes/state.
		s.log.Log(r.Context(), lvl, "http", "method", r.Method, "path", r.URL.Path, "status", sw.code,
			"dur_ms", time.Since(start).Milliseconds(), "ip", s.auth.ClientIP(r).String())
	})
}

func (s *Server) recoverer(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if v := recover(); v != nil {
				if err, ok := v.(error); ok && errors.Is(err, http.ErrAbortHandler) {
					panic(v)
				}
				s.log.Error("panic", "err", v, "path", r.URL.Path, "stack", string(debug.Stack()))
				writeError(w, http.StatusInternalServerError, "internal error")
			}
		}()
		next.ServeHTTP(w, r)
	})
}

// --- helpers -----------------------------------------------------------------

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	enc := json.NewEncoder(w)
	enc.SetEscapeHTML(true)
	_ = enc.Encode(v)
}

// apiError is the error body for every non-2xx response.
type apiError struct {
	Error string `json:"error"`
	Code  string `json:"code,omitempty"`
}

func writeError(w http.ResponseWriter, code int, msg string) {
	writeJSON(w, code, apiError{Error: msg})
}

// decode reads a JSON body strictly: unknown fields are rejected so typos in
// API clients fail instead of being silently ignored.
func decode(r *http.Request, v any) error {
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		if errors.Is(err, io.EOF) {
			return errors.New("request body is empty")
		}
		var mbe *http.MaxBytesError
		if errors.As(err, &mbe) {
			return errors.New("request body too large")
		}
		return fmt.Errorf("invalid JSON: %w", err)
	}
	if dec.More() {
		return errors.New("invalid JSON: trailing data")
	}
	return nil
}

func queryInt(r *http.Request, key string, def int) int {
	v := r.URL.Query().Get(key)
	if v == "" {
		return def
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		return def
	}
	return n
}

func queryInt64(r *http.Request, key string, def int64) int64 {
	v := r.URL.Query().Get(key)
	if v == "" {
		return def
	}
	n, err := strconv.ParseInt(v, 10, 64)
	if err != nil {
		return def
	}
	return n
}

// audit records an action by the request principal.
func (s *Server) audit(r *http.Request, action, target string, detail any, outcome string) {
	p := auth.FromContext(r.Context())
	e := store.AuditEntry{Action: action, Target: target, IP: s.auth.ClientIP(r).String(), Outcome: outcome}
	if p != nil {
		uid := p.UserID
		e.UserID = &uid
		e.Actor = p.Username
		if p.Via == "token" {
			e.Actor += fmt.Sprintf(" (token #%d)", p.TokenID)
		}
	} else {
		e.Actor = "anonymous"
	}
	if detail != nil {
		b, _ := json.Marshal(detail)
		e.Detail = b
	}
	if err := s.store.Audit(context.WithoutCancel(r.Context()), e); err != nil {
		s.log.Error("audit write failed", "err", err, "action", action)
	}
}

func idParam(r *http.Request, name string) (int64, error) {
	return strconv.ParseInt(chi.URLParam(r, name), 10, 64)
}
