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
	if _, err := s.DB.ExecContext(ctx, `UPDATE contacts SET last_seen = ?, advert_seen = ?`, now-4*86400, now-4*86400); err != nil {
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

func TestRecoveryIsNotUndoneOrTriggeredByHand(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	key := "33333333333333333333333333333333333333333333333333333333333333cc"
	now := time.Now().Unix()
	record := ContactFromRadio{PublicKey: key, Name: "before", Type: 2, OutPathLen: -1, LastAdvert: now - 10*86400, LastMod: now - 10*86400}
	if _, err := s.UpsertRadioContact(ctx, record); err != nil {
		t.Fatal(err)
	}
	// Added by hand after a long silence: nothing was heard.
	c, _, err := s.AdvertSeen(ctx, key, "typed", 1, 0, nil, nil, nil, nil, -1)
	if err != nil || c.Name != "before" || c.LastAdvert != record.LastAdvert {
		t.Fatalf("manual add counted as an advert: %+v, %v", c, err)
	}
	if c, _, err = s.AdvertSeen(ctx, key, "rebooted", 2, 1000, nil, nil, nil, nil, 0); err != nil || c.LastAdvert != 1000 {
		t.Fatalf("not recovered: %+v, %v", c, err)
	}
	// The radio syncs its unchanged, older record.
	c, err = s.UpsertRadioContact(ctx, record)
	if err != nil || c.Name != "rebooted" || c.LastAdvert != 1000 {
		t.Fatalf("sync undid the recovery: %+v, %v", c, err)
	}
	record.Name, record.LastMod = "renamed", now
	if c, err = s.UpsertRadioContact(ctx, record); err != nil || c.Name != "renamed" {
		t.Fatalf("changed radio record ignored: %+v, %v", c, err)
	}
}

func TestRepliesDoNotBlockClockRecovery(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	key := "44444444444444444444444444444444444444444444444444444444444444dd"
	now := time.Now().Unix()
	if _, _, err := s.AdvertSeen(ctx, key, "node", 2, now-10*86400, nil, nil, nil, nil, 0); err != nil {
		t.Fatal(err)
	}
	if _, err := s.DB.ExecContext(ctx, `UPDATE contacts SET advert_seen = ?`, now-4*86400); err != nil {
		t.Fatal(err)
	}
	// Still answering polls, but no advert since its clock went back.
	if err := s.TouchContactHeard(ctx, key, nil, nil, nil); err != nil {
		t.Fatal(err)
	}
	c, _, err := s.AdvertSeen(ctx, key, "rebooted", 2, 1000, nil, nil, nil, nil, 0)
	if err != nil || c.LastAdvert != 1000 {
		t.Fatalf("not recovered: %+v, %v", c, err)
	}
}
