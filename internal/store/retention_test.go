// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package store

import (
	"context"
	"strings"
	"testing"
	"time"
)

func TestPurgeMeshKeepsContactsInUse(t *testing.T) {
	s := testStore(t)
	ctx := context.Background()
	key := func(c string) string { return strings.Repeat(c, 64) }
	for _, c := range []string{"a", "b", "c"} {
		if _, err := s.DB.ExecContext(ctx, `INSERT INTO contacts(public_key, first_seen, last_seen) VALUES(?, 1, 1)`, key(c)); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := s.DB.ExecContext(ctx, `UPDATE contacts SET favorite = 1 WHERE public_key = ?`, key("b")); err != nil {
		t.Fatal(err)
	}
	if _, err := s.DB.ExecContext(ctx, `UPDATE contacts SET notes = 'mine' WHERE public_key = ?`, key("c")); err != nil {
		t.Fatal(err)
	}
	count := func() (n int) {
		if err := s.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM contacts`).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	if err := s.PurgeMesh(ctx, time.Time{}, time.Time{}); err != nil || count() != 3 {
		t.Fatalf("retention off: %d contacts, err %v", count(), err)
	}
	if err := s.PurgeMesh(ctx, time.Time{}, time.Now()); err != nil || count() != 2 {
		t.Fatalf("retention on: %d contacts, err %v", count(), err)
	}
}

func TestPurgedMessagesDoNotHideNewOnes(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	u, err := s.UpsertLocalUser(ctx, "amy", "x", "viewer")
	if err != nil {
		t.Fatal(err)
	}
	add := func() {
		if _, err := s.DB.ExecContext(ctx, `INSERT INTO messages(kind, conversation, direction, text, sender_timestamp, received_at, dedupe_key) VALUES ('channel', '1', 'in', 'hi', 1, 1, hex(randomblob(8)))`); err != nil {
			t.Fatal(err)
		}
	}
	add()
	add()
	if _, err := s.DB.ExecContext(ctx, `INSERT INTO read_state(user_id, conversation, last_read_id) VALUES (?, 'ch:1', 2)`, u.ID); err != nil {
		t.Fatal(err)
	}
	if err := s.PurgeMesh(ctx, time.Now(), time.Time{}); err != nil {
		t.Fatal(err)
	}
	add()
	cs, err := s.Conversations(ctx, u.ID)
	if err != nil || len(cs) != 1 || cs[0].Unread != 1 {
		t.Fatalf("conversations = %+v, %v", cs, err)
	}
}

func TestEchoes(t *testing.T) {
	st := testStore(t)
	ctx := context.Background()
	start := time.Now().Add(-time.Hour).UnixMilli()
	add := func(hash string, at int64, route int, path string) {
		t.Helper()
		if _, _, err := st.InsertPacket(ctx, &Packet{ReceivedAt: start + at, Raw: []byte{0}, Hash: hash, RouteType: route, PayloadType: 5, Path: path}); err != nil {
			t.Fatal(err)
		}
	}
	add("flood", 0, 1, "")
	add("flood", 200, 1, "aa")
	add("flood", 500, 1, "aa")
	add("once", 0, 1, "")
	add("direct", 0, 2, "aa")
	add("direct", 1, 2, "aa")
	add("repeat", 0, 1, "")
	add("repeat", echoWindowMS+1, 1, "") // the same content sent again, not an echo

	got, err := st.Echoes(ctx, start-1, 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || got[0].Hash != "flood" || got[0].Copies != 3 || got[0].Paths != 2 || got[0].SpreadMS != 500 || got[0].PacketID == 0 {
		t.Fatalf("echoes: %+v", got)
	}
}
