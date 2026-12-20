// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package radio

import (
	"context"
	"encoding/hex"
	"errors"
	"testing"
	"time"

	"github.com/vavallee/hoplight/internal/meshcore/sim"
	"github.com/vavallee/hoplight/internal/simseed"
)

const scenarioSpan = 14 * 24 * time.Hour

func startScenario(t *testing.T) (*fixture, sim.ScenarioInfo) {
	t.Helper()
	f := startService(t, sim.Options{Seed: 5, HopDelay: time.Millisecond, Scenarios: true})
	s, ok := f.sim.Scenario()
	if !ok {
		t.Fatal("no scenario")
	}
	// HopLight learns of contacts from the radio asynchronously.
	for _, n := range append(append([]sim.NodeRef{s.Direct, s.Remote, s.Silent, s.Fresh}, s.Relays...), append(s.DirectNeighbours, s.RemoteNeighbours...)...) {
		key := hex.EncodeToString(n.PublicKey[:])
		eventually(t, 10*time.Second, "contact "+n.Name, func() bool { _, err := f.st.ContactByKey(f.ctx, key); return err == nil })
	}
	return f, s
}

func hexKey(n sim.NodeRef) string { return hex.EncodeToString(n.PublicKey[:]) }

func hop(n sim.NodeRef) string { return hex.EncodeToString(n.PublicKey[:1]) }

func TestScenarioDirectRepeaterService(t *testing.T) {
	f, s := startScenario(t)
	ctx := f.ctx
	key := hexKey(s.Direct)
	// The companion heard its advert directly: signal and zero hops stored.
	eventually(t, 10*time.Second, "direct advert signal on the contact", func() bool {
		c, err := f.st.ContactByKey(ctx, key)
		return err == nil && c.LastSNR != nil && c.LastRSSI != nil && c.LastHops != nil && *c.LastHops == 0
	})
	c, _ := f.st.ContactByKey(ctx, key)
	if c.OutPathLen != 0 {
		t.Fatalf("direct repeater out path length %d", c.OutPathLen)
	}
	ns, err := f.svc.Neighbours(ctx, key)
	if err != nil || len(ns) != 6 {
		t.Fatalf("neighbours %d %v", len(ns), err)
	}
	var weak, strong, withAge int
	for _, n := range ns {
		if n.SNR == nil || n.HeardSecsAgo == nil {
			t.Fatalf("neighbour without SNR or age: %+v", n)
		}
		if *n.SNR < -5 {
			weak++
		}
		if *n.SNR > 8 {
			strong++
		}
		if *n.HeardSecsAgo > 0 {
			withAge++
		}
	}
	if weak == 0 || strong == 0 || withAge != 6 {
		t.Fatalf("neighbours not varied: weak %d strong %d aged %d", weak, strong, withAge)
	}
	// Neighbours resolve to contacts, so their key (not a prefix) is stored.
	if ns[0].Neighbor == "" || len(ns[0].Neighbor) != 64 {
		t.Fatalf("neighbour key %q", ns[0].Neighbor)
	}
	// A trace to a neighbour and back returns a figure for each hop.
	var tr *TraceResult
	for range 10 {
		if tr, err = f.svc.Trace(ctx, []string{hop(s.Direct), hop(s.DirectNeighbours[0]), hop(s.Direct)}, 1, nil, nil); err == nil && tr.OK {
			break
		}
	}
	if err != nil || tr == nil || !tr.OK || len(tr.SNRs) != 4 {
		t.Fatalf("trace %+v %v", tr, err)
	}
}

func TestScenarioRemoteRepeaterService(t *testing.T) {
	f, s := startScenario(t)
	ctx := f.ctx
	key := hexKey(s.Remote)
	c, err := f.st.ContactByKey(ctx, key)
	if err != nil || c.OutPathLen != 2 || c.OutPath != hop(s.Relays[0])+hop(s.Relays[1]) {
		t.Fatalf("remote contact %+v %v", c, err)
	}
	st, err := f.svc.Status(ctx, key)
	if err != nil || st.UptimeSecs == 0 || st.NoiseFloor > -90 {
		t.Fatalf("status through the relays %+v %v", st, err)
	}
	ns, err := f.svc.Neighbours(ctx, key)
	if err != nil || len(ns) != 4 {
		t.Fatalf("neighbours %d %v", len(ns), err)
	}
	// The path resolver is cached for a few seconds and may predate the contacts.
	f.svc.resolverMu.Lock()
	f.svc.resolver = nil
	f.svc.resolverMu.Unlock()
	var tr *TraceResult
	path := []string{hop(s.Relays[0]), hop(s.Relays[1]), hop(s.Remote), hop(s.Relays[1]), hop(s.Relays[0])}
	for range 15 { // a trace can be lost on a marginal hop
		if tr, err = f.svc.Trace(ctx, path, 1, nil, nil); err == nil && tr.OK {
			break
		}
	}
	if tr == nil || !tr.OK || len(tr.SNRs) != 6 || len(tr.Resolved) != 5 {
		t.Fatalf("trace through both relays: %+v %v", tr, err)
	}
	if tr.Resolved[0].Name != s.Relays[0].Name || tr.Resolved[2].Name != s.Remote.Name {
		t.Fatalf("hops resolved as %+v", tr.Resolved)
	}
}

func TestScenarioSilentRepeaterService(t *testing.T) {
	f, s := startScenario(t)
	ctx, cancel := context.WithTimeout(f.ctx, 30*time.Second)
	defer cancel()
	key := hexKey(s.Silent)
	c, err := f.st.ContactByKey(ctx, key)
	if err != nil || time.Since(time.Unix(c.LastAdvert, 0)) < 14*24*time.Hour {
		t.Fatalf("silent contact %+v %v", c, err)
	}
	if _, err := f.svc.Status(ctx, key); !errors.Is(err, ErrNoResponse) {
		t.Fatalf("status of the silent repeater: %v", err)
	}
	if _, err := f.svc.Neighbours(ctx, key); !errors.Is(err, ErrNoResponse) {
		t.Fatalf("neighbours of the silent repeater: %v", err)
	}
	if _, err := f.svc.Login(ctx, key, "password", false, true); !errors.Is(err, ErrNoResponse) {
		t.Fatalf("login to the silent repeater: %v", err)
	}
	if _, ok, _ := f.st.AdminSecret(ctx, key); ok {
		t.Fatal("password saved after a failed login")
	}
}

func TestScenarioFreshRepeaterService(t *testing.T) {
	f, s := startScenario(t)
	ctx := f.ctx
	key := hexKey(s.Fresh)
	c, _ := f.st.ContactByKey(ctx, key)
	if c.OutPathLen != -1 && c.OutPathLen != 255 {
		// Whatever the unknown-path marker is, there must be no stored hops.
		if c.OutPath != "" {
			t.Fatalf("fresh repeater has a path: %+v", c)
		}
	}
	if _, ok, err := f.st.AdminSecret(ctx, key); ok || err != nil {
		t.Fatalf("saved password %v %v", ok, err)
	}
	if _, err := simseed.Seed(ctx, f.st, f.sim, scenarioSpan, time.Now()); err != nil {
		t.Fatal(err)
	}
	if h, _ := f.st.TelemetryHistory(ctx, key, "status", 0, 100); len(h) != 0 {
		t.Fatalf("%d status samples for a repeater never contacted", len(h))
	}
	if h, _ := f.st.NeighborHistory(ctx, key, 0); len(h) != 0 {
		t.Fatalf("%d neighbour rows for a repeater never contacted", len(h))
	}
	if _, err := f.svc.Login(ctx, key, "password", false, true); err != nil {
		t.Fatalf("login to the fresh repeater: %v", err)
	}
	if _, ok, _ := f.st.AdminSecret(ctx, key); !ok {
		t.Fatal("password not saved after login")
	}
}

func TestScenarioRealisticReplies(t *testing.T) {
	f, s := startScenario(t)
	ctx := f.ctx
	if _, err := f.svc.Login(ctx, hexKey(s.Remote), "password", false, false); err != nil {
		t.Fatal(err)
	}
	// The remote repeater's clock is far from ours.
	reply, err := f.svc.RemoteCLI(ctx, hexKey(s.Remote), "clock", 5*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	got, err := time.Parse("15:04 - 2/1/2006 UTC", reply)
	if err != nil {
		t.Fatalf("clock reply %q: %v", reply, err)
	}
	if d := time.Now().UTC().Sub(got); d < 80*time.Minute || d > 100*time.Minute {
		t.Fatalf("remote clock is %s behind, want about 90 minutes", d)
	}
	lr, err := f.svc.Login(ctx, hexKey(s.Remote), "password", false, false)
	if err != nil || time.Since(time.Unix(int64(lr.ServerTime), 0)) < 80*time.Minute {
		t.Fatalf("login server time %+v %v", lr, err)
	}
	a, err := f.svc.Status(ctx, hexKey(s.Direct))
	if err != nil {
		t.Fatal(err)
	}
	b, err := f.svc.Status(ctx, hexKey(s.Direct))
	if err != nil || b.PacketsRecv < a.PacketsRecv || b.UptimeSecs < a.UptimeSecs {
		t.Fatalf("counters went down: %+v then %+v (%v)", a, b, err)
	}
	if b.RecvErrors == nil || b.RxAirSecs == nil || b.LastSNR == 0 || b.LastRSSI == 0 {
		t.Fatalf("status lacks fields: %+v", b)
	}
}

func TestSeededHistoryService(t *testing.T) {
	f, s := startScenario(t)
	ctx := f.ctx
	now := time.Now()
	seeded, err := simseed.Seed(ctx, f.st, f.sim, scenarioSpan, now)
	if err != nil || !seeded {
		t.Fatalf("seed: %v %v", seeded, err)
	}
	// Only once: the database is no longer empty.
	if again, err := simseed.Seed(ctx, f.st, f.sim, scenarioSpan, now); err != nil || again {
		t.Fatalf("seeded twice: %v %v", again, err)
	}
	key := hexKey(s.Direct)
	since := now.Add(-scenarioSpan).UnixMilli()
	st, err := f.st.TelemetryHistory(ctx, key, "status", since, 5000)
	if err != nil || len(st) < 14*24*4-2 {
		t.Fatalf("%d status samples %v", len(st), err)
	}
	if lpp, _ := f.st.TelemetryHistory(ctx, key, "lpp", since, 5000); len(lpp) < 14*24 {
		t.Fatalf("%d telemetry samples", len(lpp))
	}
	nh, err := f.st.NeighborHistory(ctx, key, since)
	if err != nil || len(nh) < 14*24*5 {
		t.Fatalf("%d neighbour rows %v", len(nh), err)
	}
	// The antenna move shows as a step in the stored neighbour rows.
	moved := hexKey(s.AntennaMoved[0])
	var before, after, nb, na float64
	for _, n := range nh {
		if n.Neighbor != moved || n.SNR == nil {
			continue
		}
		if n.TS < s.AntennaMoveAt.UnixMilli() {
			before += *n.SNR
			nb++
		} else {
			after += *n.SNR
			na++
		}
	}
	if nb < 20 || na < 20 || after/na-before/nb < 4 {
		t.Fatalf("no step in SNR for %s: %.1f (%v) -> %.1f (%v)", s.AntennaMoved[0].Name, before/nb, nb, after/na, na)
	}
	// Every stored reading carries the radio's spreading factor, so margins can be worked out.
	for _, n := range nh {
		if n.SF == nil || *n.SF != 7 {
			t.Fatalf("seeded neighbour row without SF 7: %+v", n)
		}
	}
	// One marker, kind antenna, at the move, so a comparison shows at once.
	ms, err := f.st.ListMarkers(ctx, key, time.Time{}, time.Time{})
	if err != nil || len(ms) != 1 {
		t.Fatalf("markers %v %v", ms, err)
	}
	if m := ms[0]; m.Kind != "antenna" || m.Label == "" || !m.At.Equal(s.AntennaMoveAt.Truncate(time.Millisecond)) {
		t.Fatalf("seeded marker %+v, move at %s", m, s.AntennaMoveAt)
	}
	trs, err := f.st.TracesSince(ctx, since, 0)
	if err != nil || len(trs) < 200 {
		t.Fatalf("%d traces %v", len(trs), err)
	}
	var lost int
	for _, tr := range trs {
		if tr.SF == nil || *tr.SF != 7 {
			t.Fatalf("seeded trace without SF 7: %+v", tr)
		}
		if !tr.OK {
			lost++
			if tr.Error == "" {
				t.Fatal("lost trace without an error text")
			}
		}
	}
	if lost == 0 {
		t.Fatal("no lost traces in the history")
	}
	obs, err := f.st.AdvertObservations(ctx, 0, hexKey(s.Silent), 5000)
	if err != nil || len(obs) == 0 {
		t.Fatalf("silent repeater adverts %d %v", len(obs), err)
	}
	if time.Since(time.UnixMilli(obs[0].HeardAt)) < 14*24*time.Hour {
		t.Fatalf("silent repeater newest advert %s", time.UnixMilli(obs[0].HeardAt))
	}
	if samples, _ := f.st.RadioSamples(ctx, since); len(samples) < 14*24*4-2 {
		t.Fatalf("%d radio samples", len(samples))
	}
}
