// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package store

import (
	"context"
	"testing"
)

func TestLastRepliesAndAdvertHeard(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	a := "c0ffee01aa11bb22cc33dd44ee55ff66778899aabbccddeeff00112233445566"
	b := "b0b0cafe00112233445566778899aabbccddeeff00112233445566778899aabb"
	for _, k := range []struct{ key, kind string }{{a, "status"}, {a, "status"}, {a, "lpp"}, {b, "self"}, {b, "neighbors"}} {
		if err := s.InsertTelemetry(ctx, k.key, k.kind, map[string]int{}); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.ReplaceNeighbors(ctx, b, []Neighbor{{Neighbor: "c0ffee01"}}); err != nil {
		t.Fatal(err)
	}
	got, err := s.LastReplies(ctx, "")
	if err != nil {
		t.Fatal(err)
	}
	if len(got[a]) != 2 || got[a][ReplyStatus] == 0 || got[a][ReplyTelemetry] == 0 {
		t.Errorf("a: %v", got[a])
	}
	// Only status, telemetry and the neighbour table count as replies.
	if len(got[b]) != 1 || got[b][ReplyNeighbours] == 0 {
		t.Errorf("b: %v", got[b])
	}
	one, err := s.LastReplies(ctx, a)
	if err != nil || len(one) != 1 || len(one[a]) != 2 {
		t.Errorf("single: %v %v", one, err)
	}

	if err := s.InsertAdvertObservation(ctx, AdvertObservation{PublicKey: a, HeardAt: 1000, AdvertTS: 1}, nil, nil); err != nil {
		t.Fatal(err)
	}
	if err := s.InsertAdvertObservation(ctx, AdvertObservation{PublicKey: a, HeardAt: 5000, AdvertTS: 2}, nil, nil); err != nil {
		t.Fatal(err)
	}
	adv, err := s.LastAdvertHeard(ctx, "")
	if err != nil || adv[a] != 5000 || len(adv) != 1 {
		t.Errorf("adverts: %v %v", adv, err)
	}
	if adv, _ := s.LastAdvertHeard(ctx, b); len(adv) != 0 {
		t.Errorf("b adverts: %v", adv)
	}
}
