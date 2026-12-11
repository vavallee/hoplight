// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package store

import (
	"context"
	"testing"
)

func TestOlderAdvertDoesNotMoveANode(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	key := "11111111111111111111111111111111111111111111111111111111111111aa"
	at := func(v float64) *float64 { return &v }
	if _, _, err := s.AdvertSeen(ctx, key, "node", 2, 2000, at(44), at(-63), nil, nil, 0); err != nil {
		t.Fatal(err)
	}
	if _, err := s.DB.ExecContext(ctx, `UPDATE contacts SET last_seen = 5`); err != nil {
		t.Fatal(err)
	}
	c, _, err := s.AdvertSeen(ctx, key, "old", 2, 1000, at(10), at(20), nil, nil, 0)
	if err != nil {
		t.Fatal(err)
	}
	if *c.Lat != 44 || *c.Lon != -63 || c.LastSeen != 5 || c.Name != "node" {
		t.Fatalf("older advert changed the contact: %v %v seen=%d name=%s", *c.Lat, *c.Lon, c.LastSeen, c.Name)
	}
	c, _, err = s.AdvertSeen(ctx, key, "node", 2, 3000, at(45), at(-64), nil, nil, 0)
	if err != nil {
		t.Fatal(err)
	}
	if *c.Lat != 45 || c.LastSeen == 5 {
		t.Fatalf("newer advert not applied: %v seen=%d", *c.Lat, c.LastSeen)
	}
}
