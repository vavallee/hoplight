// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package diag

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"github.com/vavallee/hoplight/internal/hops"
	"github.com/vavallee/hoplight/internal/secretbox"
	"github.com/vavallee/hoplight/internal/store"
)

func testStore(t *testing.T) (context.Context, *store.Store) {
	t.Helper()
	box, err := secretbox.New(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(context.Background(), filepath.Join(t.TempDir(), "db"), box)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.DB.Close() })
	return context.Background(), st
}

func TestRepeaters(t *testing.T) {
	ctx, st := testStore(t)
	now := time.Now()
	add := func(hash string, route int, path string, n int, snr float64) {
		t.Helper()
		if _, _, err := st.InsertPacket(ctx, &store.Packet{ReceivedAt: now.UnixMilli() - 1000, SNR: &snr, Raw: []byte{0}, Hash: hash,
			RouteType: route, PayloadType: 5, PathLen: n, Path: path}); err != nil {
			t.Fatal(err)
		}
	}
	add("A", 1, "aa,bb", 2, 4)
	add("A", 1, "bb", 1, 8) // the same packet by another path
	add("B", 2, "aa", 1, 1) // direct routing: the path was not travelled

	got, err := Repeaters(ctx, st, hops.New(nil, hops.Self{Key: "ee00"}, 200), now.Add(-time.Hour).UnixMilli(), now)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 {
		t.Fatalf("nodes: %+v", got)
	}
	by := map[string]NodeActivity{}
	for _, n := range got {
		by[n.ID] = n
	}
	aa, bb := by["?aa"], by["?bb"]
	if aa.Relayed != 1 || aa.Direct != nil || aa.HopsAway[2] != 1 {
		t.Errorf("aa: %+v", aa)
	}
	// Both copies were received from bb, but it relayed one packet.
	if bb.Relayed != 1 || bb.Direct == nil || bb.Direct.Count != 2 || bb.Direct.AvgSNR != 6 || bb.Direct.MinSNR != 4 || bb.Direct.MaxSNR != 8 {
		t.Errorf("bb: %+v %+v", bb, bb.Direct)
	}
}

func TestClocks(t *testing.T) {
	ctx, st := testStore(t)
	now := time.Now()
	add := func(key string, advertTS int64) {
		t.Helper()
		if err := st.InsertAdvertObservation(ctx, store.AdvertObservation{PublicKey: key, HeardAt: now.UnixMilli(), AdvertTS: advertTS}, nil, nil); err != nil {
			t.Fatal(err)
		}
	}
	add("aa", now.Unix()+5)
	add("bb", now.Unix()-600)
	add("cc", now.Unix()+7200)
	add("dd", 100)
	add("ee", 0) // imported: no advert time

	got, err := Clocks(ctx, st, 0)
	if err != nil {
		t.Fatal(err)
	}
	status := map[string]string{}
	for _, c := range got {
		status[c.PublicKey] = c.Status
	}
	want := map[string]string{"aa": ClockOK, "bb": ClockDrift, "cc": ClockWrong, "dd": ClockUnset}
	if len(status) != len(want) {
		t.Fatalf("%v", status)
	}
	for k, v := range want {
		if status[k] != v {
			t.Errorf("%s: %s, want %s", k, status[k], v)
		}
	}
}
