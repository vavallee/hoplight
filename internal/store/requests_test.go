// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package store

import (
	"context"
	"testing"
	"time"
)

func TestNodeRequestsFeedRepliesAndAttempts(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	a := "c0ffee01aa11bb22cc33dd44ee55ff66778899aabbccddeeff00112233445566"
	b := "b0b0cafe00112233445566778899aabbccddeeff00112233445566778899aabb"
	t0 := time.UnixMilli(1_800_000_000_000)
	rec := func(key, kind string, off time.Duration, ok bool) {
		t.Helper()
		if err := s.RecordRequest(ctx, key, kind, t0.Add(off), ok, nil); err != nil {
			t.Fatal(err)
		}
	}
	rec(a, ReplyLogin, 0, true)
	rec(a, ReplyCLI, time.Minute, true)
	rec(a, ReplyStatus, 2*time.Minute, false)
	rec(a, ReplyStatus, 3*time.Minute, false)
	rec(b, ReplyStatus, time.Minute, false)

	got, err := s.LastReplies(ctx, "")
	if err != nil {
		t.Fatal(err)
	}
	if got[a][ReplyLogin] != t0.UnixMilli() || got[a][ReplyCLI] != t0.Add(time.Minute).UnixMilli() || len(got[a]) != 2 {
		t.Errorf("a replies: %v", got[a])
	}
	if len(got[b]) != 0 {
		t.Errorf("an unanswered request counted as a reply: %v", got[b])
	}

	sum, err := s.RequestSummaries(ctx, "")
	if err != nil {
		t.Fatal(err)
	}
	if sum[a].LastAttemptAt != t0.Add(3*time.Minute).UnixMilli() || len(sum[a].Unanswered) != 2 {
		t.Errorf("a: %+v", sum[a])
	}
	if sum[b] == nil || len(sum[b].Unanswered) != 1 {
		t.Errorf("b: %+v", sum[b])
	}
	// Unanswered requests before the latest answered one are not listed.
	rec(a, ReplyStatus, 4*time.Minute, true)
	sum, _ = s.RequestSummaries(ctx, a)
	if len(sum) != 1 || len(sum[a].Unanswered) != 0 || sum[a].LastAttemptAt != t0.Add(4*time.Minute).UnixMilli() {
		t.Errorf("after answer: %+v", sum[a])
	}

	if err := s.Purge(ctx, t0.Add(2*time.Minute)); err != nil {
		t.Fatal(err)
	}
	sum, _ = s.RequestSummaries(ctx, "")
	if sum[b] != nil {
		t.Errorf("retention kept %+v", sum[b])
	}
}

func TestSpreadingFactorStoredWithTraceAndNeighbours(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	key := "c0ffee01aa11bb22cc33dd44ee55ff66778899aabbccddeeff00112233445566"
	sf := 10
	if _, err := s.InsertTrace(ctx, &TraceRecord{HashSize: 1, Path: []string{"c0"}, OK: true, SF: &sf}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.InsertTrace(ctx, &TraceRecord{HashSize: 1, Path: []string{"c0"}}); err != nil {
		t.Fatal(err)
	}
	ts, err := s.TracesSince(ctx, 0, 0)
	if err != nil || len(ts) != 2 || ts[0].SF == nil || *ts[0].SF != 10 || ts[1].SF != nil {
		t.Fatalf("traces: %+v %v", ts, err)
	}
	l, _ := s.ListTraces(ctx, 10, 0)
	if len(l) != 2 || l[1].SF == nil || *l[1].SF != 10 {
		t.Errorf("list: %+v", l)
	}
	snr := 4.5
	if err := s.ReplaceNeighbors(ctx, key, []Neighbor{{Neighbor: "b0b0cafe", SNR: &snr, SF: &sf}, {Neighbor: "aa11", SNR: &snr}}); err != nil {
		t.Fatal(err)
	}
	for name, f := range map[string]func() ([]Neighbor, error){
		"history": func() ([]Neighbor, error) { return s.NeighborHistory(ctx, key, 0) },
		"latest":  func() ([]Neighbor, error) { return s.LatestNeighbors(ctx, key) },
	} {
		ns, err := f()
		if err != nil || len(ns) != 2 {
			t.Fatalf("%s: %v %v", name, ns, err)
		}
		withSF := 0
		for _, n := range ns {
			if n.SF != nil {
				withSF++
				if *n.SF != 10 || n.Neighbor != "b0b0cafe" {
					t.Errorf("%s: %+v", name, n)
				}
			}
		}
		if withSF != 1 {
			t.Errorf("%s: %d rows with sf", name, withSF)
		}
	}
}
