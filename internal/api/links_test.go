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
	rep := "6d8f68e34e6a4fff56b0d7abfab4469efc07eba498576f38400b5397aaf7b737"
	hemlock := "1bcece8b0d180488e2551ba9e5bdb11a48aa839831aa533fe5ac127acc033ea9"
	if _, err := st.UpsertRadioContact(ctx, store.ContactFromRadio{PublicKey: hemlock, Name: "HEMLOCK", Type: 2}); err != nil {
		t.Fatal(err)
	}
	since := time.Now().Add(-time.Hour).UnixMilli()

	snr, ago := 5.5, int64(120)
	// Two snapshots of the same hearing collapse to one sample.
	for range 2 {
		if err := st.ReplaceNeighbors(ctx, rep, []store.Neighbor{{Neighbor: "1bcece8b", SNR: &snr, HeardSecsAgo: &ago}}); err != nil {
			t.Fatal(err)
		}
	}
	for _, tr := range []store.TraceRecord{
		{TS: time.Now().UnixMilli(), HashSize: 4, Path: []string{"6d8f68e3"}, OK: true, SNRs: []float64{12, 11.5}},
		{TS: time.Now().UnixMilli(), HashSize: 4, Path: []string{"6d8f68e3", "1bcece8b", "6d8f68e3"}, OK: true, SNRs: []float64{12, 10.2, -1.8, 11}},
		{TS: time.Now().UnixMilli(), HashSize: 1, Path: []string{"6d", "1b", "6d"}, OK: true, SNRs: []float64{12, 9, -2, 11}},
		{TS: time.Now().UnixMilli(), HashSize: 4, Path: []string{"6d8f68e3", "37cfe0ef", "6d8f68e3"}, OK: false},
		{TS: time.Now().UnixMilli(), HashSize: 4, Path: []string{"1bcece8b"}, OK: true, SNRs: []float64{3, 4}}, // another repeater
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
	// Every form of HEMLOCK's hash resolves to its full key; the unknown
	// neighbour keeps its prefix.
	for _, i := range []int{0, 2, 3} {
		if got[i].Peer != hemlock {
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
	if f := got[3]; f.Peer != "37cfe0ef" || f.OK || f.TX != nil {
		t.Errorf("failed trace sample %+v", f)
	}
}
