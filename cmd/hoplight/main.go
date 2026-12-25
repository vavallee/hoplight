// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

// Command hoplight is the HopLight server: a self-hosted web console for a
// MeshCore companion radio.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"github.com/vavallee/hoplight/internal/api"
	"github.com/vavallee/hoplight/internal/auth"
	"github.com/vavallee/hoplight/internal/config"
	"github.com/vavallee/hoplight/internal/diag"
	"github.com/vavallee/hoplight/internal/events"
	"github.com/vavallee/hoplight/internal/fanout"
	"github.com/vavallee/hoplight/internal/metrics"
	"github.com/vavallee/hoplight/internal/radio"
	"github.com/vavallee/hoplight/internal/secretbox"
	"github.com/vavallee/hoplight/internal/store"
	"github.com/vavallee/hoplight/internal/webui"
)

var (
	version = "dev"
	commit  = "unknown"
)

func main() {
	cmd := "serve"
	if len(os.Args) > 1 {
		cmd = os.Args[1]
	}
	var err error
	switch cmd {
	case "serve":
		err = serve()
	case "healthcheck":
		err = healthcheck()
	case "version", "--version", "-v":
		fmt.Printf("hoplight %s (%s)\n", version, commit)
	case "import-remoteterm":
		err = importRemoteTerm(os.Args[2:])
	case "add-integration":
		err = addIntegration(os.Args[2:])
	case "reset-password":
		err = resetPassword(os.Args[2:], os.Stdin)
	case "mcp":
		err = runMCP(os.Args[2:])
	case "help", "--help", "-h":
		usage()
	default:
		usage()
		os.Exit(2)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, "hoplight:", err)
		os.Exit(1)
	}
}

func usage() {
	fmt.Fprint(os.Stderr, `usage: hoplight [command]

commands:
  serve                       run the server (default)
  healthcheck                 exit 0 if the local server answers /healthz
  import-remoteterm <db>      import contacts, channels and messages from a
                              Remote Terminal for MeshCore database
  add-integration <type> <name> [json]
                              create an integration, for example a community
                              packet feed; takes effect at the next start
  reset-password <username>   set a local account's password, read from standard
                              input; re-enables it and ends its sessions
  mcp --url <base> [--token-file <path>]
                              serve MCP tools on standard input/output for an
                              AI agent, calling the HopLight API at <base> with
                              the token in HOPLIGHT_TOKEN or the file
  version                     print version

Configuration is read from HOPLIGHT_* environment variables; see README.
`)
}

func newLogger(cfg *config.Config) *slog.Logger {
	var lvl slog.Level
	if err := lvl.UnmarshalText([]byte(cfg.LogLevel)); err != nil {
		lvl = slog.LevelInfo
	}
	opts := &slog.HandlerOptions{Level: lvl}
	var h slog.Handler
	if cfg.LogFormat == "text" {
		h = slog.NewTextHandler(os.Stderr, opts)
	} else {
		h = slog.NewJSONHandler(os.Stderr, opts)
	}
	return slog.New(h)
}

// openStore opens the database with the secret key, creating the data
// directory if needed.
func openStore(ctx context.Context, cfg *config.Config) (*store.Store, error) {
	if err := os.MkdirAll(cfg.DataDir, 0o700); err != nil {
		return nil, fmt.Errorf("data dir: %w", err)
	}
	box, err := secretbox.LoadOrCreate(cfg.SecretKey, filepath.Join(cfg.DataDir, "secret.key"))
	if err != nil {
		return nil, err
	}
	return store.Open(ctx, filepath.Join(cfg.DataDir, "hoplight.db"), box)
}

func serve() error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	log := newLogger(cfg)
	api.Version, api.Commit = version, commit
	log.Info("starting hoplight", "version", version, "commit", commit, "auth_mode", cfg.Auth.Mode, "radio", cfg.Radio.Transport)

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	st, err := openStore(ctx, cfg)
	if err != nil {
		return err
	}
	defer func() { _ = st.Close() }()

	authSvc := auth.New(cfg, st, log.With("component", "auth"))
	if err := authSvc.Bootstrap(ctx); err != nil {
		return err
	}

	bus := events.New()
	dial, err := dialer(ctx, cfg, st, log.With("component", "sim"))
	if err != nil {
		return err
	}
	radioSvc := radio.New(cfg.Radio, st, bus, log.With("component", "radio"), dial)
	go radioSvc.Run(ctx)

	m := metrics.New()
	go m.Run(ctx, bus, st)
	go housekeeping(ctx, cfg, st, log)

	if err := st.FailStaleDiagRuns(ctx); err != nil {
		return err
	}
	diagMgr := diag.New(radioSvc, st, bus, log.With("component", "diag"), cfg.TxMinSpacing)

	fan := fanout.New(st, bus, log.With("component", "fanout"), fanout.Policy{Allow: cfg.EgressAllow})
	fan.Radio, fan.Version, fan.RepeaterPoll = radioSvc, "HopLight/"+version+"-"+commit, cfg.Radio.RepeaterPoll
	go fan.Run(ctx)

	srv := api.New(api.Deps{Config: cfg, Log: log.With("component", "http"), Store: st, Auth: authSvc, Bus: bus, Radio: radioSvc, Diag: diagMgr, Fanout: fan})
	var mainMetrics http.Handler
	if cfg.MetricsListen == "" {
		mainMetrics = m.Handler()
	}
	httpSrv := &http.Server{
		Addr:              cfg.Listen,
		Handler:           srv.Handler(webui.Handler(), mainMetrics),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       120 * time.Second,
		// No Read/WriteTimeout: WebSocket streams and mesh requests that
		// wait on over-the-air replies are long-lived. Request bodies are
		// capped by maxBody and handlers carry their own deadlines.
		BaseContext: func(net.Listener) context.Context { return ctx },
	}
	errc := make(chan error, 2)
	go func() {
		log.Info("http listening", "addr", cfg.Listen, "base_url", cfg.BaseURL.String())
		errc <- httpSrv.ListenAndServe()
	}()
	var metricsSrv *http.Server
	if cfg.MetricsListen != "" {
		mux := http.NewServeMux()
		mux.Handle("/metrics", m.Handler())
		metricsSrv = &http.Server{Addr: cfg.MetricsListen, Handler: mux, ReadHeaderTimeout: 10 * time.Second}
		go func() {
			log.Info("metrics listening", "addr", cfg.MetricsListen)
			errc <- metricsSrv.ListenAndServe()
		}()
	}

	select {
	case <-ctx.Done():
	case err := <-errc:
		if !errors.Is(err, http.ErrServerClosed) {
			return err
		}
	}
	log.Info("shutting down")
	sctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	_ = httpSrv.Shutdown(sctx)
	if metricsSrv != nil {
		_ = metricsSrv.Shutdown(sctx)
	}
	return nil
}

// housekeeping purges expired sessions and time-series data hourly.
func housekeeping(ctx context.Context, cfg *config.Config, st *store.Store, log *slog.Logger) {
	run := func() {
		if err := st.PurgeSessions(ctx, time.Now().Add(-cfg.Auth.SessionIdleTTL).Unix()); err != nil {
			log.Warn("purge sessions", "err", err)
		}
		if err := st.Purge(ctx, time.Now().Add(-cfg.PacketRetention)); err != nil {
			log.Warn("purge time series", "err", err)
		}
		cutoff := func(keep time.Duration) time.Time {
			if keep <= 0 {
				return time.Time{}
			}
			return time.Now().Add(-keep)
		}
		if err := st.PurgeMesh(ctx, cutoff(cfg.MessageRetention), cutoff(cfg.ContactRetention)); err != nil {
			log.Warn("purge messages and contacts", "err", err)
		}
		if err := st.PurgeAudit(ctx, time.Now().AddDate(-1, 0, 0)); err != nil {
			log.Warn("purge audit", "err", err)
		}
	}
	run()
	t := time.NewTicker(time.Hour)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			run()
		}
	}
}

// healthcheck probes the local server; used as the container HEALTHCHECK
// (the distroless image has no shell or curl).
func healthcheck() error {
	listen := os.Getenv("HOPLIGHT_LISTEN")
	if listen == "" {
		listen = ":8080"
	}
	host, port, err := net.SplitHostPort(listen)
	if err != nil {
		return err
	}
	if host == "" || host == "0.0.0.0" || host == "::" {
		host = "127.0.0.1"
	}
	c := &http.Client{Timeout: 3 * time.Second}
	resp, err := c.Get("http://" + net.JoinHostPort(host, port) + "/healthz")
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("healthz returned %s", resp.Status)
	}
	return nil
}

func dialer(ctx context.Context, cfg *config.Config, st *store.Store, log *slog.Logger) (radio.Dialer, error) {
	switch strings.ToLower(cfg.Radio.Transport) {
	case "none":
		return nil, nil
	case "sim":
		return simRadio(ctx, cfg, st, log).Dial, nil
	default:
		d := radio.DefaultDialer(cfg.Radio)
		if d == nil {
			return nil, fmt.Errorf("unsupported radio transport %q", cfg.Radio.Transport)
		}
		return d, nil
	}
}
