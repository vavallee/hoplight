// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package diag

import (
	"context"
	"math"
	"strings"
	"testing"
	"time"

	"github.com/vavallee/hoplight/internal/hops"
	"github.com/vavallee/hoplight/internal/store"
)

func key(prefix string) string { return prefix + strings.Repeat("0", 64-len(prefix)) }

func addNode(ctx context.Context, t *testing.T, st *store.Store, k, name string, typ int, lat, lon float64) {
	t.Helper()
	if _, _, err := st.AdvertSeen(ctx, k, name, typ, time.Now().Unix(), &lat, &lon, nil, nil, 0); err != nil {
		t.Fatal(err)
	}
}

func hear(ctx context.Context, t *testing.T, st *store.Store, k string, pathLen int, snr float64) {
	t.Helper()
	if err := st.InsertAdvertObservation(ctx, store.AdvertObservation{PublicKey: k, HeardAt: time.Now().UnixMilli(), RouteType: 1,
		PathLen: pathLen, HashSize: 1, SNR: &snr}, nil, nil); err != nil {
		t.Fatal(err)
	}
}

func TestBuildCoverage(t *testing.T) {
	ctx, st := testStore(t)
	north, east, relayed, bogus := key("aa"), key("bb"), key("cc"), key("dd")
	addNode(ctx, t, st, north, "north", 2, 45.1, -66)
	addNode(ctx, t, st, east, "east", 2, 45, -65.9)
	addNode(ctx, t, st, relayed, "relayed", 2, 46, -66)
	addNode(ctx, t, st, bogus, "bogus", 2, -45, 114)
	hear(ctx, t, st, north, 0, 4)
	hear(ctx, t, st, north, 0, 8)
	hear(ctx, t, st, east, 0, -2)
	hear(ctx, t, st, relayed, 1, 9)
	hear(ctx, t, st, bogus, 0, 1)
	since := time.Now().Add(-time.Hour).UnixMilli()

	got, err := BuildCoverage(ctx, st, hops.Self{Lat: 45, Lon: -66}, since, 1000)
	if err != nil {
		t.Fatal(err)
	}
	if !got.HasPosition || len(got.Nodes) != 2 || got.Unplaced != 1 {
		t.Fatalf("coverage: %+v", got)
	}
	n, e := got.Nodes[0], got.Nodes[1] // farthest first
	if n.Name != "north" || math.Abs(n.KM-11.1) > 0.2 || n.Bearing > 0.1 || n.Count != 2 || n.AvgSNR != 6 || n.BestSNR != 8 {
		t.Errorf("north: %+v", n)
	}
	if e.Name != "east" || math.Abs(e.Bearing-90) > 0.2 {
		t.Errorf("east: %+v", e)
	}
	none, err := BuildCoverage(ctx, st, hops.Self{}, since, 1000)
	if err != nil || none.HasPosition || len(none.Nodes) != 0 {
		t.Fatalf("without a position: %+v %v", none, err)
	}
}

func TestBuildCoverageHonoursTheDistanceLimit(t *testing.T) {
	ctx, st := testStore(t)
	north, east := key("aa"), key("bb")
	addNode(ctx, t, st, north, "north", 2, 45.1, -66) // about 11 km
	addNode(ctx, t, st, east, "east", 2, 45, -65.5)   // about 39 km
	hear(ctx, t, st, north, 0, 4)
	hear(ctx, t, st, east, 0, 4)

	got, err := BuildCoverage(ctx, st, hops.Self{Lat: 45, Lon: -66}, time.Now().Add(-time.Hour).UnixMilli(), 20)
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Nodes) != 1 || got.Nodes[0].Name != "north" || got.Unplaced != 1 {
		t.Fatalf("coverage: %+v", got)
	}
}

func TestBuildLinks(t *testing.T) {
	ctx, st := testStore(t)
	me, a, b := key("ee"), key("aa"), key("bb")
	addNode(ctx, t, st, a, "A", 2, 0, 0)
	addNode(ctx, t, st, b, "B", 2, 0, 0)
	// me -> aa -> bb -> aa -> me
	if _, err := st.InsertTrace(ctx, &store.TraceRecord{HashSize: 1, Path: []string{"aa", "bb", "aa"}, OK: true, SNRs: []float64{8, 4, -6, 7}}); err != nil {
		t.Fatal(err)
	}
	// A failed trace says nothing about any link.
	if _, err := st.InsertTrace(ctx, &store.TraceRecord{HashSize: 1, Path: []string{"aa"}, SNRs: []float64{99, 99}}); err != nil {
		t.Fatal(err)
	}
	c := key("cc")
	hear(ctx, t, st, c, 0, 3) // heard, but nothing says how it hears us

	got, err := BuildLinks(ctx, st, hops.New(mustContacts(ctx, t, st), hops.Self{Key: me}, 200), me, "me", time.Now().Add(-time.Hour).UnixMilli())
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Links) != 2 || got.OneWay != 1 {
		t.Fatalf("links: %+v", got)
	}
	ab, mine := got.Links[0], got.Links[1] // most lopsided first
	if ab.A.Name != "A" || ab.B.Name != "B" || ab.AB.SNR != 4 || ab.BA.SNR != -6 || ab.Delta != 10 {
		t.Errorf("A-B: %+v", ab)
	}
	if mine.A.Name != "me" || mine.B.Name != "A" || mine.AB.SNR != 8 || mine.BA.SNR != 7 {
		t.Errorf("me-A: %+v", mine)
	}
}

func mustContacts(ctx context.Context, t *testing.T, st *store.Store) []store.Contact {
	t.Helper()
	cs, err := st.ListContacts(ctx, store.ContactFilter{})
	if err != nil {
		t.Fatal(err)
	}
	return cs
}

func TestBuildCollisions(t *testing.T) {
	ctx, st := testStore(t)
	addNode(ctx, t, st, key("aa11"), "one", 2, 0, 0)
	addNode(ctx, t, st, key("aa22"), "two", 2, 0, 0)
	addNode(ctx, t, st, key("bb33"), "three", 3, 0, 0)
	addNode(ctx, t, st, key("aa44"), "phone", 1, 0, 0) // companions do not relay
	add := func(hash string, route int, path string, n int) {
		t.Helper()
		if _, _, err := st.InsertPacket(ctx, &store.Packet{ReceivedAt: time.Now().UnixMilli(), Raw: []byte{0}, Hash: hash,
			RouteType: route, PayloadType: 5, PathLen: n, Path: path}); err != nil {
			t.Fatal(err)
		}
	}
	add("A", 1, "aa,bb,cc", 3)
	add("B", 1, "aa22", 1)
	add("C", 2, "aa", 1) // direct routing: not a travelled path

	got, err := BuildCollisions(ctx, st, time.Now().Add(-time.Hour).UnixMilli(), 200)
	if err != nil {
		t.Fatal(err)
	}
	if got.Repeaters != 3 || len(got.Widths) != 3 {
		t.Fatalf("collisions: %+v", got)
	}
	one, two := got.Widths[0], got.Widths[1]
	if one.Shared != 2 || len(one.Groups) != 1 || one.Groups[0].Prefix != "aa" || one.Groups[0].Heard != 1 ||
		one.Hops != 3 || one.Ambiguous != 1 || one.Unknown != 1 {
		t.Errorf("1 byte: %+v", one)
	}
	if two.Shared != 0 || two.Hops != 1 || two.Ambiguous != 0 {
		t.Errorf("2 bytes: %+v", two)
	}
}
