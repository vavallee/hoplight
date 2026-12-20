// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

// Package diag runs multi-step network diagnostics against the mesh: the
// repeater link test (login, status, neighbours and traces) and repeated
// traces. Every transmission HopLight originates here is spaced by at least
// the configured minimum, and the remote CLI is restricted to an allowlist of
// read-only commands (plus "clock sync"), because these runs execute on a
// shared community mesh.
package diag

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"runtime/debug"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/vavallee/hoplight/internal/events"
	"github.com/vavallee/hoplight/internal/meshcore/protocol"
	"github.com/vavallee/hoplight/internal/radio"
	"github.com/vavallee/hoplight/internal/store"
)

// AllowedCLI lists the only remote CLI commands a diagnostic run may send.
var AllowedCLI = map[string]bool{
	"clock": true, "clock sync": true, "get radio.rxgain": true, "get tx": true,
	"neighbors": true, "discover.neighbors": true, "ver": true, "get radio": true,
}

// MaxTraces caps the traces a single run may send.
const MaxTraces = 20

// Radio is the radio surface diagnostics need.
type Radio interface {
	State() radio.State
	Login(ctx context.Context, key, password string, useSaved, save bool) (*radio.LoginResult, error)
	Status(ctx context.Context, key string) (*protocol.RepeaterStatus, error)
	RemoteCLI(ctx context.Context, key, command string, timeout time.Duration) (string, error)
	Trace(ctx context.Context, hops []string, hashSize int, userID, runID *int64, meta ...radio.TraceMeta) (*radio.TraceResult, error)
}

// Manager runs one diagnostic at a time (the radio is shared).
type Manager struct {
	radio      Radio
	store      *store.Store
	bus        *events.Bus
	log        *slog.Logger
	minSpacing time.Duration

	mu      sync.Mutex
	running int64
	cancel  context.CancelFunc
}

// New creates a manager. minSpacing is the floor for spacing between
// transmissions.
func New(r Radio, st *store.Store, bus *events.Bus, log *slog.Logger, minSpacing time.Duration) *Manager {
	return &Manager{radio: r, store: st, bus: bus, log: log, minSpacing: minSpacing}
}

// MinSpacing returns the enforced transmission spacing floor.
func (m *Manager) MinSpacing() time.Duration { return m.minSpacing }

// ErrBusy is returned when another run is in progress.
var ErrBusy = errors.New("another diagnostic run is in progress")

// InvalidError is a parameter error.
type InvalidError struct{ Msg string }

func (e *InvalidError) Error() string { return e.Msg }

func invalid(f string, a ...any) error { return &InvalidError{Msg: fmt.Sprintf(f, a...)} }

// Cancel stops the run with the given id if it is running.
func (m *Manager) Cancel(id int64) bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.running != id || m.cancel == nil {
		return false
	}
	m.cancel()
	return true
}

// Running returns the id of the active run, or 0.
func (m *Manager) Running() int64 {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.running
}

// run is the shared execution context of one diagnostic.
type run struct {
	m       *Manager
	id      int64
	userID  *int64
	spacing time.Duration
	lastTx  time.Time
	traces  int
	mu      sync.Mutex
	result  map[string]any
	logs    []LogLine
}

// LogLine is one progress line.
type LogLine struct {
	TS  int64  `json:"ts"`
	Msg string `json:"msg"`
}

func (m *Manager) start(kind string, params any, userID *int64, spacing time.Duration, fn func(ctx context.Context, r *run) error) (int64, error) {
	if m.radio.State().State != radio.StateConnected {
		return 0, radio.ErrNotConnected
	}
	m.mu.Lock()
	if m.running != 0 {
		m.mu.Unlock()
		return 0, ErrBusy
	}
	id, err := m.store.CreateDiagRun(context.Background(), kind, params, userID)
	if err != nil {
		m.mu.Unlock()
		return 0, err
	}
	// A run waits its turn behind other transmissions rather than recording a
	// full queue as a lost packet.
	ctx, cancel := context.WithTimeout(radio.Patient(context.Background()), 2*time.Hour)
	m.running, m.cancel = id, cancel
	m.mu.Unlock()

	r := &run{m: m, id: id, userID: userID, spacing: spacing, result: map[string]any{"kind": kind}}
	go func() {
		defer cancel()
		defer func() {
			m.mu.Lock()
			m.running, m.cancel = 0, nil
			m.mu.Unlock()
		}()
		err := func() (err error) {
			defer func() {
				if v := recover(); v != nil {
					m.log.Error("panic in diagnostic run", "id", id, "panic", v, "stack", string(debug.Stack()))
					err = fmt.Errorf("internal error")
				}
			}()
			return fn(ctx, r)
		}()
		status := "done"
		switch {
		case errors.Is(err, context.Canceled):
			status = "cancelled"
			r.logf("cancelled")
		case err != nil:
			status = "failed"
			r.set("error", err.Error())
			r.logf("failed: %v", err)
		default:
			r.logf("finished")
		}
		r.persist(status, true)
	}()
	r.persist("running", false)
	return id, nil
}

func (r *run) logf(format string, a ...any) {
	r.mu.Lock()
	r.logs = append(r.logs, LogLine{TS: time.Now().UnixMilli(), Msg: fmt.Sprintf(format, a...)})
	r.mu.Unlock()
	r.persist("running", false)
}

func (r *run) set(key string, v any) {
	r.mu.Lock()
	r.result[key] = v
	r.mu.Unlock()
}

func (r *run) persist(status string, finished bool) {
	r.mu.Lock()
	res := make(map[string]any, len(r.result)+1)
	for k, v := range r.result {
		res[k] = v
	}
	res["log"] = append([]LogLine(nil), r.logs...)
	r.mu.Unlock()
	if err := r.m.store.UpdateDiagRun(context.Background(), r.id, status, res, finished); err != nil {
		r.m.log.Error("persist diag run", "err", err, "id", r.id)
	}
	r.m.bus.Publish(events.DiagRunUpdated, map[string]any{"id": r.id, "status": status, "result": res})
}

// tx waits out the spacing before an action that transmits.
func (r *run) tx(ctx context.Context) error {
	if !r.lastTx.IsZero() {
		wait := time.Until(r.lastTx.Add(r.spacing))
		if wait > 0 {
			t := time.NewTimer(wait)
			select {
			case <-ctx.Done():
				t.Stop()
				return ctx.Err()
			case <-t.C:
			}
		}
	}
	r.lastTx = time.Now()
	return nil
}

func (r *run) sleep(ctx context.Context, d time.Duration) error {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}

// CLIResult records one remote CLI exchange.
type CLIResult struct {
	TS      int64  `json:"ts"`
	Command string `json:"command"`
	Reply   string `json:"reply,omitempty"`
	Error   string `json:"error,omitempty"`
}

func (r *run) cli(ctx context.Context, key, cmd string) CLIResult {
	res := CLIResult{TS: time.Now().UnixMilli(), Command: cmd}
	if !AllowedCLI[cmd] {
		res.Error = "command not in the diagnostic allowlist"
		return res
	}
	if err := r.tx(ctx); err != nil {
		res.Error = err.Error()
		return res
	}
	r.logf("cli: %s", cmd)
	out, err := r.m.radio.RemoteCLI(ctx, key, cmd, 0)
	if err != nil {
		res.Error = err.Error()
	} else {
		res.Reply = out
	}
	return res
}

// MetaFor builds the route record stored with a trace along hops. via names
// the relays before the target and must be the start of hops. A trace with a
// target and no via is recorded as direct; with no target it is unknown.
func MetaFor(target string, hops, via []string) (radio.TraceMeta, error) {
	target = strings.ToLower(strings.TrimSpace(target))
	if target != "" {
		if _, err := hex.DecodeString(target); err != nil {
			return radio.TraceMeta{}, invalid("target must be hex")
		}
	}
	if len(via) > len(hops) {
		return radio.TraceMeta{}, invalid("via is longer than hops")
	}
	for i, v := range via {
		if !strings.EqualFold(v, hops[i]) {
			return radio.TraceMeta{}, invalid("via must be the first hops of the path")
		}
	}
	m := radio.TraceMeta{Target: target, Route: store.RouteUnknown}
	switch {
	case len(via) > 0:
		m.Route = store.RouteRemote
		for _, v := range via {
			m.Via = append(m.Via, strings.ToLower(v))
		}
	case target != "":
		m.Route = store.RouteDirect
	}
	return m, nil
}

// TraceAttempt is one trace in a run.
type TraceAttempt struct {
	TS       int64     `json:"ts"`
	HashSize int       `json:"hash_size"`
	Path     []string  `json:"path"`
	OK       bool      `json:"ok"`
	SNRs     []float64 `json:"snrs,omitempty"`
	RTTms    int64     `json:"rtt_ms"`
	Error    string    `json:"error,omitempty"`
}

func (r *run) trace(ctx context.Context, hops []string, hashSize int, meta radio.TraceMeta) (TraceAttempt, error) {
	if r.traces >= MaxTraces {
		return TraceAttempt{}, errors.New("trace budget exhausted")
	}
	if err := r.tx(ctx); err != nil {
		return TraceAttempt{}, err
	}
	r.traces++
	runID := r.id
	res, err := r.m.radio.Trace(ctx, hops, hashSize, r.userID, &runID, meta)
	a := TraceAttempt{TS: time.Now().UnixMilli(), HashSize: hashSize, Path: hops}
	if res != nil {
		a.OK, a.SNRs, a.RTTms, a.Error = res.OK, res.SNRs, res.DurationMS, res.Error
	}
	if err != nil {
		if errors.Is(err, context.Canceled) {
			return a, err
		}
		a.Error = err.Error()
	}
	return a, nil
}

func (r *run) status(ctx context.Context, key string) map[string]any {
	if err := r.tx(ctx); err != nil {
		return map[string]any{"error": err.Error()}
	}
	st, err := r.m.radio.Status(ctx, key)
	if err != nil {
		return map[string]any{"error": err.Error()}
	}
	b, _ := json.Marshal(st)
	out := map[string]any{}
	_ = json.Unmarshal(b, &out)
	out["ts"] = time.Now().UnixMilli()
	return out
}

// Neighbor is a parsed "neighbors" CLI line.
type Neighbor struct {
	Prefix string  `json:"prefix"`
	AgeS   int     `json:"age_s"`
	SNR    float64 `json:"snr_db"`
}

// ParseNeighbors parses "prefix:age_seconds:snr_x4" lines.
func ParseNeighbors(text string) []Neighbor {
	out := []Neighbor{}
	if strings.Contains(text, "-none-") {
		return out
	}
	for _, line := range strings.FieldsFunc(text, func(r rune) bool { return r == '\n' || r == '\r' }) {
		parts := strings.Split(strings.TrimSpace(line), ":")
		if len(parts) != 3 {
			continue
		}
		age, err1 := strconv.Atoi(parts[1])
		snr, err2 := strconv.Atoi(parts[2])
		if err1 != nil || err2 != nil {
			continue
		}
		out = append(out, Neighbor{Prefix: strings.ToLower(parts[0]), AgeS: age, SNR: float64(snr) / 4})
	}
	return out
}

// TraceSummary aggregates attempts of one trace test.
type TraceSummary struct {
	Test      string     `json:"test"`
	Attempts  int        `json:"attempts"`
	Successes int        `json:"successes"`
	HopStats  []HopStats `json:"hop_stats"`
	RTT       *Stat      `json:"rtt_ms,omitempty"`
}

// HopStats are SNR statistics for one hop position.
type HopStats struct {
	Index  int     `json:"index"`
	Median float64 `json:"median"`
	Min    float64 `json:"min"`
	Max    float64 `json:"max"`
	Mean   float64 `json:"mean"`
	N      int     `json:"n"`
}

// Stat is a min/median/max triple.
type Stat struct {
	Min    float64 `json:"min"`
	Median float64 `json:"median"`
	Max    float64 `json:"max"`
}

func median(xs []float64) float64 {
	if len(xs) == 0 {
		return math.NaN()
	}
	s := append([]float64(nil), xs...)
	sort.Float64s(s)
	n := len(s)
	if n%2 == 1 {
		return s[n/2]
	}
	return (s[n/2-1] + s[n/2]) / 2
}

func round2(f float64) float64 { return math.Round(f*100) / 100 }

// Summarize computes per-hop SNR statistics over successful attempts.
func Summarize(name string, attempts []TraceAttempt) TraceSummary {
	s := TraceSummary{Test: name, Attempts: len(attempts), HopStats: []HopStats{}}
	var ok []TraceAttempt
	var rtts []float64
	for _, a := range attempts {
		if a.OK {
			ok = append(ok, a)
			rtts = append(rtts, float64(a.RTTms))
		}
	}
	s.Successes = len(ok)
	if len(ok) == 0 {
		return s
	}
	hops := 0
	for _, a := range ok {
		hops = max(hops, len(a.SNRs))
	}
	for i := 0; i < hops; i++ {
		var xs []float64
		for _, a := range ok {
			if i < len(a.SNRs) {
				xs = append(xs, a.SNRs[i])
			}
		}
		if len(xs) == 0 {
			continue
		}
		h := HopStats{Index: i, Median: round2(median(xs)), Min: xs[0], Max: xs[0], N: len(xs)}
		sum := 0.0
		for _, x := range xs {
			h.Min, h.Max = math.Min(h.Min, x), math.Max(h.Max, x)
			sum += x
		}
		h.Mean = round2(sum / float64(len(xs)))
		s.HopStats = append(s.HopStats, h)
	}
	sort.Float64s(rtts)
	s.RTT = &Stat{Min: rtts[0], Median: median(rtts), Max: rtts[len(rtts)-1]}
	return s
}

// statusDeltas computes after-before for numeric status fields.
func statusDeltas(before, after map[string]any) map[string]float64 {
	out := map[string]float64{}
	for k, bv := range before {
		if k == "ts" {
			continue
		}
		b, ok1 := bv.(float64)
		a, ok2 := after[k].(float64)
		if ok1 && ok2 {
			out[k] = round2(a - b)
		}
	}
	return out
}
