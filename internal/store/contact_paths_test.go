// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package store

import (
	"context"
	"testing"
	"time"
)

func TestContactPathHistoryRecordsChangesOnly(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	clk := fixedClock(t, time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC))
	if _, err := s.UpsertRadioContact(ctx, ContactFromRadio{PublicKey: keyHilltop, Name: "Pine Hill RPT", Type: 2, OutPathLen: -1}); err != nil {
		t.Fatal(err)
	}
	// No stored route and no earlier row: nothing to record.
	if ps, err := s.ContactPaths(ctx, keyHilltop, 0, 0); err != nil || len(ps) != 0 {
		t.Fatalf("flood with no history: %+v %v", ps, err)
	}
	set := func(pathLen int, path string) {
		t.Helper()
		if err := s.SetContactPath(ctx, keyHilltop, pathLen, path); err != nil {
			t.Fatal(err)
		}
	}
	set(2, "a1b2")
	*clk = clk.Add(time.Hour)
	set(2, "a1b2") // unchanged: last_seen moves, no new row
	*clk = clk.Add(time.Hour)
	set(3, "a1b2c3")
	*clk = clk.Add(time.Hour)
	set(-1, "") // reset to flood is a change too
	ps, err := s.ContactPaths(ctx, keyHilltop, 0, 0)
	if err != nil || len(ps) != 3 {
		t.Fatalf("rows: %+v %v", ps, err)
	}
	a, b, c := ps[0], ps[1], ps[2]
	if a.Path != "a1b2" || a.Hops != 2 || a.HashSize != 1 || a.FirstSeen != time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC).UnixMilli() || a.LastSeen != a.FirstSeen+time.Hour.Milliseconds() {
		t.Errorf("first row: %+v", a)
	}
	if b.Path != "a1b2c3" || b.Hops != 3 {
		t.Errorf("second row: %+v", b)
	}
	if c.Hops != -1 || c.Path != "" || c.PathLen != -1 {
		t.Errorf("flood row: %+v", c)
	}
}

func TestContactPathHashSizeAndPacketHops(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	fixedClock(t, time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC))
	if _, err := s.UpsertRadioContact(ctx, ContactFromRadio{PublicKey: keyHilltop, Name: "Pine Hill RPT", Type: 2, OutPathLen: -1}); err != nil {
		t.Fatal(err)
	}
	// 2-byte hashes, 2 hops: out_path_len = (2-1)<<6 | 2.
	if err := s.SetContactPath(ctx, keyHilltop, 1<<6|2, "a1b2c3d4"); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.AdvertSeen(ctx, keyHilltop, "Pine Hill RPT", 2, 100, nil, nil, nil, nil, 2); err != nil {
		t.Fatal(err)
	}
	if err := s.TouchContactHeard(ctx, keyHilltop, nil, nil, intp(3)); err != nil {
		t.Fatal(err)
	}
	ps, err := s.ContactPaths(ctx, keyHilltop, 0, 0)
	if err != nil || len(ps) != 1 {
		t.Fatalf("%+v %v", ps, err)
	}
	p := ps[0]
	if p.HashSize != 2 || p.Hops != 2 || p.HeardHops == nil || *p.HeardHops != 3 || p.HeardCount != 2 {
		t.Errorf("row: %+v heard=%v", p, p.HeardHops)
	}
}

func TestContactPathsRangeKeepsTheRouteInUseAtTheStart(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	t0 := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	clk := fixedClock(t, t0)
	if _, err := s.UpsertRadioContact(ctx, ContactFromRadio{PublicKey: keyHilltop, Name: "Pine Hill RPT", Type: 2, OutPathLen: -1}); err != nil {
		t.Fatal(err)
	}
	for i, p := range []string{"a1", "b2", "c3"} {
		*clk = t0.Add(time.Duration(i) * 24 * time.Hour)
		if err := s.SetContactPath(ctx, keyHilltop, 1, p); err != nil {
			t.Fatal(err)
		}
	}
	*clk = t0.Add(3 * 24 * time.Hour)
	// Range starts mid-way through the second route: it overlaps rows 2 and 3.
	ps, err := s.ContactPaths(ctx, keyHilltop, t0.Add(36*time.Hour).UnixMilli(), t0.Add(72*time.Hour).UnixMilli())
	if err != nil || len(ps) != 2 || ps[0].Path != "b2" || ps[1].Path != "c3" {
		t.Fatalf("%+v %v", ps, err)
	}
}

func TestInsertHistoryStoresRoutePeriodsAndReplacesLiveRowsInsideThem(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	t0 := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	fixedClock(t, t0.Add(14*24*time.Hour))
	// The radio synced first and recorded the current route as just now.
	if _, err := s.UpsertRadioContact(ctx, ContactFromRadio{PublicKey: keyHilltop, Name: "Pine Hill RPT", Type: 2, OutPathLen: 2, OutPath: "c3d4"}); err != nil {
		t.Fatal(err)
	}
	h := intp(2)
	err := s.InsertHistory(ctx, HistoryBatch{Paths: []HistoryPath{
		{Key: keyHilltop, PathLen: 2, Path: "a1b2", FirstSeen: t0.UnixMilli(), LastSeen: t0.Add(9 * 24 * time.Hour).UnixMilli(), HeardHops: h, HeardCount: 5},
		{Key: keyHilltop, PathLen: 2, Path: "c3d4", FirstSeen: t0.Add(9 * 24 * time.Hour).UnixMilli(), LastSeen: t0.Add(14 * 24 * time.Hour).UnixMilli(), HeardHops: h, HeardCount: 7},
	}})
	if err != nil {
		t.Fatal(err)
	}
	ps, err := s.ContactPaths(ctx, keyHilltop, 0, 0)
	if err != nil || len(ps) != 2 || ps[0].Path != "a1b2" || ps[1].Path != "c3d4" || ps[1].HeardCount != 7 || ps[0].Until == nil || *ps[0].Until != ps[1].FirstSeen {
		t.Fatalf("%+v %v", ps, err)
	}
}
