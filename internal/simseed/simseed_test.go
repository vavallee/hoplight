// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package simseed

import (
	"context"
	"encoding/hex"
	"path/filepath"
	"testing"
	"time"

	"github.com/vavallee/hoplight/internal/diag"
	"github.com/vavallee/hoplight/internal/meshcore/sim"
	"github.com/vavallee/hoplight/internal/secretbox"
	"github.com/vavallee/hoplight/internal/store"
)

func TestSeedStoresTheRemoteRepeatersRouteChangeAndSkewedAdverts(t *testing.T) {
	ctx := context.Background()
	box, err := secretbox.New(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(ctx, filepath.Join(t.TempDir(), "t.db"), box)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	now := time.Date(2026, 12, 10, 15, 0, 0, 0, time.UTC)
	r := sim.New(sim.Options{Seed: 42, Scenarios: true, Clock: func() time.Time { return now }})
	s, _ := r.Scenario()
	if ok, err := Seed(ctx, st, r, 14*24*time.Hour, now); err != nil || !ok {
		t.Fatalf("seed: %v %v", ok, err)
	}
	key := hex.EncodeToString(s.Remote.PublicKey[:])
	ps, err := st.ContactPaths(ctx, key, 0, 0)
	if err != nil || len(ps) != 2 || ps[0].Hops != 2 || ps[1].Hops != 2 || ps[0].Path == ps[1].Path {
		t.Fatalf("paths: %+v %v", ps, err)
	}
	if ps[0].Until == nil || ps[1].Until != nil || ps[1].LastSeen != now.UnixMilli() {
		t.Errorf("periods: %+v", ps)
	}
	c, err := st.ContactByKey(ctx, key)
	if err != nil || c.OutPath != ps[1].Path || c.OutPathLen != 2 {
		t.Fatalf("contact route %q/%d, latest period %q: %v", c.OutPath, c.OutPathLen, ps[1].Path, err)
	}
	// The remote repeater's clock is 90 minutes slow and reachability says so.
	re, err := diag.ContactReachability(ctx, st, nil, key, 0, now)
	if err != nil || re.ClockSkewSecs == nil || *re.ClockSkewSecs > -5300 || *re.ClockSkewSecs < -5500 || re.ClockStatus != diag.ClockWrong {
		t.Errorf("clock: %+v %v", re, err)
	}
	// Reading the same route back from the radio does not add a change.
	if _, err := st.UpsertRadioContact(ctx, store.ContactFromRadio{PublicKey: key, Name: c.Name, Type: c.Type, OutPathLen: c.OutPathLen, OutPath: c.OutPath}); err != nil {
		t.Fatal(err)
	}
	if again, _ := st.ContactPaths(ctx, key, 0, 0); len(again) != 2 {
		t.Errorf("%d periods after a sync", len(again))
	}
}
