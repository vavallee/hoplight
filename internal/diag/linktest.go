// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package diag

import (
	"context"
	"encoding/hex"
	"strings"
	"time"

	"github.com/vavallee/hoplight/internal/radio"
	"github.com/vavallee/hoplight/internal/store"
)

// LinkTestParams configures a repeater link test.
type LinkTestParams struct {
	// Repeater is the full public key of the repeater under test (yours).
	Repeater string `json:"repeater"`
	// Target is a neighbouring repeater's key or prefix (>= 2 hex chars);
	// empty skips trace B.
	Target           string `json:"target"`
	TracesA          int    `json:"traces_a"`
	TracesB          int    `json:"traces_b"`
	SpacingSecs      int    `json:"spacing_secs"`
	DiscoverWaitSecs int    `json:"discover_wait_secs"`
	SkipCLI          bool   `json:"skip_cli"`
	NoClockSync      bool   `json:"no_clock_sync"`
	// Login with the saved repeater password before the CLI steps.
	Login bool `json:"login"`
}

func (p *LinkTestParams) normalize(min time.Duration) error {
	p.Repeater = strings.ToLower(strings.TrimSpace(p.Repeater))
	p.Target = strings.ToLower(strings.TrimSpace(p.Target))
	if b, err := hex.DecodeString(p.Repeater); err != nil || len(b) != 32 {
		return invalid("repeater must be a full 64-hex public key")
	}
	if p.Target != "" {
		if _, err := hex.DecodeString(p.Target); err != nil || len(p.Target) < 2 || len(p.Target)%2 != 0 {
			return invalid("target must be a hex key or prefix (even length, >= 2 chars)")
		}
	}
	if p.TracesA == 0 {
		p.TracesA = 3
	}
	if p.TracesB == 0 && p.Target != "" {
		p.TracesB = 10
	}
	if p.Target == "" {
		p.TracesB = 0
	}
	if p.TracesA < 1 || p.TracesB < 0 || p.TracesA+p.TracesB > MaxTraces {
		return invalid("traces_a (>= 1) + traces_b must be <= %d", MaxTraces)
	}
	minS := int(min.Seconds())
	if p.SpacingSecs == 0 {
		p.SpacingSecs = max(30, minS)
	}
	if p.SpacingSecs < minS {
		return invalid("spacing_secs must be >= %d (HOPLIGHT_TX_MIN_SPACING)", minS)
	}
	if p.DiscoverWaitSecs == 0 {
		p.DiscoverWaitSecs = 90
	}
	if p.DiscoverWaitSecs < 10 || p.DiscoverWaitSecs > 600 {
		return invalid("discover_wait_secs must be 10..600")
	}
	return nil
}

// StartLinkTest validates params and starts the run in the background.
func (m *Manager) StartLinkTest(p LinkTestParams, userID *int64) (int64, error) {
	if err := p.normalize(m.minSpacing); err != nil {
		return 0, err
	}
	return m.start("link_test", p, userID, time.Duration(p.SpacingSecs)*time.Second, func(ctx context.Context, r *run) error {
		return linkTest(ctx, r, p)
	})
}

func linkTest(ctx context.Context, r *run, p LinkTestParams) error {
	R, T := p.Repeater, p.Target
	st := r.m.radio.State()
	if st.Device != nil {
		r.set("companion", map[string]any{"firmware": st.Device.FirmwareVersion, "build": st.Device.BuildDate, "model": st.Device.Model})
	}

	if p.Login {
		if err := r.tx(ctx); err != nil {
			return err
		}
		r.logf("login with saved password")
		lr, err := r.m.radio.Login(ctx, R, "", true, false)
		if err != nil {
			r.set("login", map[string]any{"error": err.Error()})
			r.logf("login failed: %v (CLI steps will likely fail)", err)
		} else {
			r.set("login", lr)
		}
	}

	if !p.NoClockSync {
		r.set("clock_sync", []CLIResult{r.cli(ctx, R, "clock"), r.cli(ctx, R, "clock sync")})
		if ctx.Err() != nil {
			return ctx.Err()
		}
	}

	r.logf("status (before)")
	before := r.status(ctx, R)
	r.set("status_before", before)

	if !p.SkipCLI {
		var cli []CLIResult
		for _, c := range []string{"clock", "get radio.rxgain", "get tx", "neighbors", "discover.neighbors"} {
			cli = append(cli, r.cli(ctx, R, c))
			if ctx.Err() != nil {
				return ctx.Err()
			}
		}
		r.set("cli", cli)
		r.logf("waiting %ds for neighbour discovery", p.DiscoverWaitSecs)
		if err := r.sleep(ctx, time.Duration(p.DiscoverWaitSecs)*time.Second); err != nil {
			return err
		}
		cli = append(cli, r.cli(ctx, R, "neighbors"))
		r.set("cli", cli)
		nb, na := ParseNeighbors(cli[3].Reply), ParseNeighbors(cli[5].Reply)
		r.set("neighbors_before", nb)
		r.set("neighbors_after", na)
		r.set("neighbors_change", neighborChange(nb, na))
	}

	// Trace A: companion -> R -> companion, falling back 4 -> 2 -> 1 byte
	// hashes (older firmware on the path only understands 1-byte hashes).
	hashSize := 0
	var attemptsA []TraceAttempt
	for _, hb := range []int{4, 2, 1} {
		var batch []TraceAttempt
		for i := 0; i < p.TracesA && r.traces < MaxTraces-p.TracesB; i++ {
			r.logf("trace A (%dB) %d/%d", hb, i+1, p.TracesA)
			a, err := r.trace(ctx, []string{R[:hb*2]}, hb, radio.TraceMeta{Target: R, Route: store.RouteDirect})
			if err != nil {
				return err
			}
			batch = append(batch, a)
			r.set("trace_a", append(attemptsA, batch...))
		}
		attemptsA = append(attemptsA, batch...)
		if anyOK(batch) {
			hashSize = hb
			break
		}
	}
	r.set("trace_a", attemptsA)
	r.set("trace_hash_size", hashSize)

	// Trace B: R -> T -> R.
	var attemptsB []TraceAttempt
	if T != "" && hashSize > 0 {
		hb := min(hashSize, len(T)/2)
		hops := []string{R[:hb*2], T[:hb*2], R[:hb*2]}
		for i := 0; i < p.TracesB; i++ {
			r.logf("trace B %d/%d", i+1, p.TracesB)
			a, err := r.trace(ctx, hops, hb, radio.TraceMeta{Target: T, Route: store.RouteDirect})
			if err != nil {
				return err
			}
			attemptsB = append(attemptsB, a)
			r.set("trace_b", attemptsB)
		}
	} else if T != "" {
		r.logf("trace A never succeeded; skipping trace B")
	}
	r.set("trace_b", attemptsB)

	r.logf("status (after)")
	after := r.status(ctx, R)
	r.set("status_after", after)
	if _, bad := before["error"]; !bad {
		if _, bad := after["error"]; !bad {
			r.set("status_delta", statusDeltas(before, after))
		}
	}
	summary := []TraceSummary{Summarize("A: companion → repeater → companion", attemptsA)}
	if T != "" {
		summary = append(summary, Summarize("B: repeater → target → repeater", attemptsB))
	}
	r.set("summary", summary)
	return nil
}

func anyOK(as []TraceAttempt) bool {
	for _, a := range as {
		if a.OK {
			return true
		}
	}
	return false
}

func neighborChange(before, after []Neighbor) map[string]any {
	b, a := map[string]Neighbor{}, map[string]Neighbor{}
	for _, n := range before {
		b[n.Prefix] = n
	}
	for _, n := range after {
		a[n.Prefix] = n
	}
	added, removed := []string{}, []string{}
	changed := []map[string]any{}
	for k, n := range a {
		o, ok := b[k]
		if !ok {
			added = append(added, k)
			continue
		}
		if o.SNR != n.SNR {
			changed = append(changed, map[string]any{"prefix": k, "snr_before": o.SNR, "snr_after": n.SNR})
		}
	}
	for k := range b {
		if _, ok := a[k]; !ok {
			removed = append(removed, k)
		}
	}
	return map[string]any{"added": added, "removed": removed, "snr_changed": changed}
}

// RepeatTraceParams configures a repeated trace along a fixed path.
type RepeatTraceParams struct {
	Hops        []string `json:"hops"`
	HashSize    int      `json:"hash_size"`
	Count       int      `json:"count"`
	SpacingSecs int      `json:"spacing_secs"`
	// Target and Via are optional: the node the trace measures and the relays
	// before it (the first hops of Hops). They are stored with each trace so
	// link data knows how the target was reached.
	Target string   `json:"target"`
	Via    []string `json:"via"`
}

// StartRepeatTrace runs Count traces along Hops and summarises per-hop SNR.
func (m *Manager) StartRepeatTrace(p RepeatTraceParams, userID *int64) (int64, error) {
	if len(p.Hops) == 0 {
		return 0, invalid("hops are required")
	}
	switch p.HashSize {
	case 0:
		p.HashSize = 1
	case 1, 2, 4, 8:
	default:
		return 0, invalid("hash size must be 1, 2, 4 or 8")
	}
	if p.Count == 0 {
		p.Count = 5
	}
	if p.Count < 1 || p.Count > MaxTraces {
		return 0, invalid("count must be 1..%d", MaxTraces)
	}
	minS := int(m.minSpacing.Seconds())
	if p.SpacingSecs == 0 {
		p.SpacingSecs = max(minS, 10)
	}
	if p.SpacingSecs < minS {
		return 0, invalid("spacing_secs must be >= %d (HOPLIGHT_TX_MIN_SPACING)", minS)
	}
	for i, h := range p.Hops {
		p.Hops[i] = strings.ToLower(strings.TrimSpace(h))
		if b, err := hex.DecodeString(p.Hops[i]); err != nil || len(b) < p.HashSize {
			return 0, invalid("hop %d must be at least %d hex bytes", i+1, p.HashSize)
		}
		p.Hops[i] = p.Hops[i][:p.HashSize*2]
	}
	meta, err := MetaFor(p.Target, p.Hops, p.Via)
	if err != nil {
		return 0, err
	}
	return m.start("repeat_trace", p, userID, time.Duration(p.SpacingSecs)*time.Second, func(ctx context.Context, r *run) error {
		var attempts []TraceAttempt
		for i := 0; i < p.Count; i++ {
			r.logf("trace %d/%d", i+1, p.Count)
			a, err := r.trace(ctx, p.Hops, p.HashSize, meta)
			if err != nil {
				return err
			}
			attempts = append(attempts, a)
			r.set("attempts", attempts)
		}
		r.set("summary", []TraceSummary{Summarize(strings.Join(p.Hops, " → "), attempts)})
		return nil
	})
}
