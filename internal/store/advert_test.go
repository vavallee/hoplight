// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package store

import (
	"context"
	"testing"
	"time"
)

func TestNodeWhoseClockWentBackRecovers(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	key := "22222222222222222222222222222222222222222222222222222222222222bb"
	seen := func(name string, ts int64) *Contact {
		c, _, err := s.AdvertSeen(ctx, key, name, 2, ts, nil, nil, nil, nil, 0)
		if err != nil {
			t.Fatal(err)
		}
		return c
	}
	now := time.Now().Unix()
	seen("future", now+1_000_000)
	if c := seen("fixed", now); c.Name != "fixed" || c.LastAdvert != now {
		t.Fatalf("bad future time kept: %s %d", c.Name, c.LastAdvert)
	}
	if _, err := s.DB.ExecContext(ctx, `UPDATE contacts SET last_seen = ?`, now-4*86400); err != nil {
		t.Fatal(err)
	}
	if c := seen("rebooted", 1000); c.Name != "rebooted" || c.LastAdvert != 1000 || c.LastSeen < now {
		t.Fatalf("silent node not recovered: %s %d %d", c.Name, c.LastAdvert, c.LastSeen)
	}
}

func TestOlderAdvertDoesNotMoveANode(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	key := "11111111111111111111111111111111111111111111111111111111111111aa"
	at := func(v float64) *float64 { return &v }
	if _, _, err := s.AdvertSeen(ctx, key, "node", 2, 2000, at(44), at(-63), nil, nil, 0); err != nil {
		t.Fatal(err)
	}
	seen := time.Now().Unix() - 60
	if _, err := s.DB.ExecContext(ctx, `UPDATE contacts SET last_seen = ?`, seen); err != nil {
		t.Fatal(err)
	}
	c, _, err := s.AdvertSeen(ctx, key, "old", 2, 1000, at(10), at(20), nil, nil, 0)
	if err != nil {
		t.Fatal(err)
	}
	if *c.Lat != 44 || *c.Lon != -63 || c.LastSeen != seen || c.Name != "node" {
		t.Fatalf("older advert changed the contact: %v %v seen=%d name=%s", *c.Lat, *c.Lon, c.LastSeen, c.Name)
	}
	c, _, err = s.AdvertSeen(ctx, key, "node", 2, 3000, at(45), at(-64), nil, nil, 0)
	if err != nil {
		t.Fatal(err)
	}
	if *c.Lat != 45 || c.LastSeen == seen {
		t.Fatalf("newer advert not applied: %v seen=%d", *c.Lat, c.LastSeen)
	}
}
