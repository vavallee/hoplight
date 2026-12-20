// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package diag

import (
	"testing"
	"time"

	"github.com/vavallee/hoplight/internal/store"
)

func TestContactReachabilityFromStore(t *testing.T) {
	ctx, st := testStore(t)
	key := "c0ffee01aa11bb22cc33dd44ee55ff66778899aabbccddeeff00112233445566"
	other := "b0b0cafe00112233445566778899aabbccddeeff00112233445566778899aabb"
	for _, k := range []string{key, other} {
		if _, err := st.UpsertRadioContact(ctx, store.ContactFromRadio{PublicKey: k, Name: "Pine Hill RPT", Type: 2, OutPathLen: 255}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := ContactReachability(ctx, st, nil, "00"+key[2:], 0, time.Now()); err == nil {
		t.Error("unknown contact: want an error")
	}
	r, err := ContactReachability(ctx, st, nil, key, 0, time.Now())
	if err != nil || r.State != StateNeverReplied {
		t.Fatalf("fresh contact: %v %+v", err, r)
	}

	if err := st.InsertTelemetry(ctx, key, "status", map[string]int{"batt": 1}); err != nil {
		t.Fatal(err)
	}
	// Another node's reply must not count.
	r, _ = ContactReachability(ctx, st, nil, other, 0, time.Now())
	if r.State != StateNeverReplied {
		t.Fatalf("other node: %+v", r)
	}
	if err := st.ReplaceNeighbors(ctx, key, []store.Neighbor{{Neighbor: "b0b0cafe"}}); err != nil {
		t.Fatal(err)
	}
	r, err = ContactReachability(ctx, st, nil, key, 0, time.Now())
	if err != nil || r.State != StateAnswering || r.LastReplyKind != "neighbours" && r.LastReplyKind != "status" {
		t.Fatalf("%v %+v", err, r)
	}
	// An hour and a bit later with nothing new and nothing heard.
	r, _ = ContactReachability(ctx, st, nil, key, 0, time.Now().Add(3*time.Hour))
	if r.State != StateSilent || r.Since == nil {
		t.Errorf("later: %+v", r)
	}

	heard := time.Now().Add(time.Hour).UnixMilli()
	if err := st.InsertAdvertObservation(ctx, store.AdvertObservation{PublicKey: key, HeardAt: heard, AdvertTS: heard / 1000}, nil, nil); err != nil {
		t.Fatal(err)
	}
	r, _ = ContactReachability(ctx, st, nil, key, 0, time.Now().Add(90*time.Minute))
	if r.State != StateHeardNotAnswering || r.LastAdvertAt == nil || r.ClockStatus != ClockOK {
		t.Errorf("heard: %+v", r)
	}
}

func TestRepeaterReachabilityBriefs(t *testing.T) {
	ctx, st := testStore(t)
	key := "c0ffee01aa11bb22cc33dd44ee55ff66778899aabbccddeeff00112233445566"
	if _, err := st.UpsertRadioContact(ctx, store.ContactFromRadio{PublicKey: key, Name: "Pine Hill RPT", Type: 2, OutPathLen: 255}); err != nil {
		t.Fatal(err)
	}
	if err := st.InsertTelemetry(ctx, key, "status", map[string]int{}); err != nil {
		t.Fatal(err)
	}
	m, err := ReachabilityBriefs(ctx, st, 0, time.Now())
	if err != nil || m[key].State != StateAnswering || m[key].LastReplyKind != "status" {
		t.Fatalf("%v %+v", err, m[key])
	}
	if _, ok := m["nobody"]; ok {
		t.Error("unexpected key")
	}
}
