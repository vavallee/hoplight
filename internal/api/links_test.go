// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package api

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"github.com/vavallee/hoplight/internal/secretbox"
	"github.com/vavallee/hoplight/internal/store"
)

func TestRepeaterLinks(t *testing.T) {
	ctx := context.Background()
	box, err := secretbox.New(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(ctx, filepath.Join(t.TempDir(), "t.db"), box)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	rep := "c0ffee01aa11bb22cc33dd44ee55ff66778899aabbccddeeff00112233445566"
	ridge := "b0b0cafe00112233445566778899aabbccddeeff00112233445566778899aabb"
	if _, err := st.UpsertRadioContact(ctx, store.ContactFromRadio{PublicKey: ridge, Name: "Ridge", Type: 2}); err != nil {
		t.Fatal(err)
	}
	since := time.Now().Add(-time.Hour).UnixMilli()

	snr, ago := 5.5, int64(120)
	// Two snapshots of the same hearing collapse to one sample.
	for range 2 {
		if err := st.ReplaceNeighbors(ctx, rep, []store.Neighbor{{Neighbor: "b0b0cafe", SNR: &snr, HeardSecsAgo: &ago}}); err != nil {
			t.Fatal(err)
		}
	}
	for _, tr := range []store.TraceRecord{
		{TS: time.Now().UnixMilli(), HashSize: 4, Path: []string{"c0ffee01"}, OK: true, SNRs: []float64{12, 11.5}},
		{TS: time.Now().UnixMilli(), HashSize: 4, Path: []string{"c0ffee01", "b0b0cafe", "c0ffee01"}, OK: true, SNRs: []float64{12, 10.2, -1.8, 11}},
		{TS: time.Now().UnixMilli(), HashSize: 1, Path: []string{"c0", "b0", "c0"}, OK: true, SNRs: []float64{12, 9, -2, 11}},
		{TS: time.Now().UnixMilli(), HashSize: 4, Path: []string{"c0ffee01", "deadbeef", "c0ffee01"}, OK: false},
		{TS: time.Now().UnixMilli(), HashSize: 4, Path: []string{"b0b0cafe"}, OK: true, SNRs: []float64{3, 4}}, // another repeater
	} {
		if _, err := st.InsertTrace(ctx, &tr); err != nil {
			t.Fatal(err)
		}
	}
	got, err := repeaterLinks(ctx, st, rep, since)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 5 {
		t.Fatalf("got %d samples, want 5: %+v", len(got), got)
	}
	// Every form of Ridge's hash resolves to its full key; the unknown
	// neighbour keeps its prefix.
	for _, i := range []int{0, 2, 3} {
		if got[i].Peer != ridge {
			t.Errorf("sample %d peer %q, want the full key", i, got[i].Peer)
		}
	}
	got = append(got[:3], got[4:]...)
	n := got[0]
	if n.Source != "neighbours" || *n.RX != 5.5 || time.Now().UnixMilli()-n.TS < 110_000 {
		t.Errorf("neighbour sample %+v", n)
	}
	if c := got[1]; c.Peer != "" || *c.RX != 12 || *c.TX != 11.5 {
		t.Errorf("companion sample %+v", c)
	}
	if b := got[2]; *b.TX != 10.2 || *b.RX != -1.8 {
		t.Errorf("neighbour trace sample %+v", b)
	}
	if f := got[3]; f.Peer != "deadbeef" || f.OK || f.TX != nil {
		t.Errorf("failed trace sample %+v", f)
	}
}

func TestLinkSamplesCarrySpreadingFactor(t *testing.T) {
	ctx := context.Background()
	box, _ := secretbox.New(make([]byte, 32))
	st, err := store.Open(ctx, filepath.Join(t.TempDir(), "t.db"), box)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	rep := "c0ffee01aa11bb22cc33dd44ee55ff66778899aabbccddeeff00112233445566"
	snr, ago := 5.5, int64(10)
	sf10, sf7 := 10, 7
	if err := st.ReplaceNeighbors(ctx, rep, []store.Neighbor{{Neighbor: "b0b0cafe", SNR: &snr, HeardSecsAgo: &ago, SF: &sf10}}); err != nil {
		t.Fatal(err)
	}
	for _, tr := range []store.TraceRecord{
		{HashSize: 4, Path: []string{"c0ffee01"}, OK: true, SNRs: []float64{12, 11.5}, SF: &sf7},
		{HashSize: 4, Path: []string{"c0ffee01"}, OK: true, SNRs: []float64{12, 11.5}}, // recorded before sf was stored
	} {
		if _, err := st.InsertTrace(ctx, &tr); err != nil {
			t.Fatal(err)
		}
	}
	got, err := repeaterLinks(ctx, st, rep, time.Now().Add(-time.Hour).UnixMilli())
	if err != nil || len(got) != 3 {
		t.Fatalf("%v %+v", err, got)
	}
	if got[0].Source != "neighbours" || got[0].SF == nil || *got[0].SF != 10 {
		t.Errorf("neighbour sample sf: %+v", got[0])
	}
	if got[1].SF == nil || *got[1].SF != 7 || got[2].SF != nil {
		t.Errorf("trace samples sf: %v %v", got[1].SF, got[2].SF)
	}
}
