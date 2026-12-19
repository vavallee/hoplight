// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package store

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"
)

func secretOf(b byte) []byte { return bytes.Repeat([]byte{b}, 16) }

func intp(v int) *int { return &v }

func TestChannelSecretIsEncryptedAtRestAndHiddenFromJSON(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	secret := []byte("0123456789abcdef")
	ch, err := s.UpsertChannel(ctx, "Local", secret, 42, intp(1))
	if err != nil {
		t.Fatal(err)
	}
	var raw []byte
	if err := s.DB.QueryRowContext(ctx, `SELECT secret FROM channels`).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(raw, secret) {
		t.Fatal("channel secret stored in plain text")
	}
	got, err := s.ChannelByID(ctx, ch.ID)
	if err != nil || !bytes.Equal(got.Secret, secret) {
		t.Fatalf("secret did not round trip: %v", err)
	}
	b, _ := json.Marshal(got)
	if bytes.Contains(b, secret) || strings.Contains(string(b), "secret") {
		t.Errorf("channel JSON exposes the secret: %s", b)
	}
}

func TestUpsertChannelMatchesBySecretAndKeepsSlotsUnique(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	a, _ := s.UpsertChannel(ctx, "A", secretOf(1), 1, intp(0))
	b, _ := s.UpsertChannel(ctx, "B", secretOf(2), 2, intp(1))
	again, err := s.UpsertChannel(ctx, "A renamed", secretOf(1), 1, nil)
	if err != nil || again.ID != a.ID || again.Name != "A renamed" || again.RadioIndex == nil || *again.RadioIndex != 0 {
		t.Fatalf("same secret must be the same channel and keep its slot: %+v %v", again, err)
	}
	if kept, _ := s.UpsertChannel(ctx, "", secretOf(1), 1, nil); kept.Name != "A renamed" {
		t.Errorf("an empty name erased the name: %q", kept.Name)
	}
	moved, _ := s.UpsertChannel(ctx, "A", secretOf(1), 1, intp(1))
	if *moved.RadioIndex != 1 {
		t.Fatalf("slot not moved: %v", moved.RadioIndex)
	}
	if b, _ = s.ChannelByID(ctx, b.ID); b.RadioIndex != nil {
		t.Errorf("two channels share slot 1: %v", *b.RadioIndex)
	}
	if got, err := s.ChannelByRadioIndex(ctx, 1); err != nil || got.ID != a.ID {
		t.Errorf("ChannelByRadioIndex: %+v %v", got, err)
	}
	if all, _ := s.ListChannels(ctx); len(all) != 2 {
		t.Errorf("%d channels, want 2", len(all))
	}
}

func TestChannelSlotAndMetaUpdates(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	a, _ := s.UpsertChannel(ctx, "A", secretOf(1), 1, intp(3))
	b, _ := s.UpsertChannel(ctx, "B", secretOf(2), 2, intp(5))
	if err := s.ClearChannelSlotsFrom(ctx, 4); err != nil {
		t.Fatal(err)
	}
	a, _ = s.ChannelByID(ctx, a.ID)
	b, _ = s.ChannelByID(ctx, b.ID)
	if a.RadioIndex == nil || b.RadioIndex != nil {
		t.Errorf("slots >= 4 should be cleared: %v %v", a.RadioIndex, b.RadioIndex)
	}
	if err := s.SetChannelRadioIndex(ctx, b.ID, intp(3)); err != nil {
		t.Fatal(err)
	}
	if a, _ = s.ChannelByID(ctx, a.ID); a.RadioIndex != nil {
		t.Error("taking a slot must free it from its previous holder")
	}
	yes, scope := true, "region-1"
	if err := s.UpdateChannelMeta(ctx, b.ID, &yes, &scope); err != nil {
		t.Fatal(err)
	}
	if b, _ = s.ChannelByID(ctx, b.ID); !b.Muted || b.FloodScope != "region-1" {
		t.Errorf("%+v", b)
	}
	if err := s.DeleteChannel(ctx, b.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.ChannelByID(ctx, b.ID); err == nil {
		t.Error("deleted channel still found")
	}
}

func addMsg(t *testing.T, s *Store, key string, m Message) *Message {
	t.Helper()
	got, _, err := s.InsertMessage(context.Background(), &m, key)
	if err != nil {
		t.Fatal(err)
	}
	return got
}

func TestListMessagesPagingAndSearch(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	var ids []int64
	for i, text := range []string{"alpha", "100% sure", "beta_x", "gamma"} {
		m := addMsg(t, s, "k"+string(rune('a'+i)), Message{Kind: "channel", Conversation: "1", Direction: "in", Text: text, SenderName: "Ridge"})
		ids = append(ids, m.ID)
	}
	addMsg(t, s, "dm", Message{Kind: "dm", Conversation: "c0ffee01", Direction: "in", Text: "private"})

	newest, _ := s.ListMessages(ctx, MessageFilter{Kind: "channel", Conversation: "1", Limit: 2})
	if len(newest) != 2 || newest[0].Text != "gamma" || newest[1].Text != "beta_x" {
		t.Fatalf("newest first: %+v", newest)
	}
	older, _ := s.ListMessages(ctx, MessageFilter{Kind: "channel", Conversation: "1", BeforeID: newest[1].ID})
	if len(older) != 2 || older[0].Text != "100% sure" {
		t.Errorf("before: %+v", older)
	}
	newer, _ := s.ListMessages(ctx, MessageFilter{Kind: "channel", AfterID: ids[1]})
	if len(newer) != 2 || newer[0].Text != "beta_x" || newer[1].Text != "gamma" {
		t.Errorf("after must be oldest first: %+v", newer)
	}
	for q, want := range map[string]int{"%": 1, "_": 1, "BETA": 1, "ridge": 4, "nothing": 0} {
		got, _ := s.ListMessages(ctx, MessageFilter{Kind: "channel", Query: q})
		if len(got) != want {
			t.Errorf("query %q matched %d, want %d", q, len(got), want)
		}
	}
	if dms, _ := s.ListMessages(ctx, MessageFilter{Kind: "dm"}); len(dms) != 1 {
		t.Errorf("kind filter: %d", len(dms))
	}
}

func TestListMessagesCapsLimit(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	for i := 0; i < 120; i++ {
		addMsg(t, s, "k"+string(rune(0x100+i)), Message{Kind: "channel", Conversation: "1", Direction: "in", Text: "x"})
	}
	for limit, want := range map[int]int{0: 100, -1: 100, 501: 100, 7: 7} {
		if got, _ := s.ListMessages(ctx, MessageFilter{Limit: limit}); len(got) != want {
			t.Errorf("limit %d returned %d, want %d", limit, len(got), want)
		}
	}
}

func TestUpdateMessageStatusKeepsTheAckWhenNoneIsGiven(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	m := addMsg(t, s, "k", Message{Kind: "dm", Conversation: "c0ffee01", Direction: "out", Text: "hi", Status: "sending"})
	ack := uint32(0xDEADBEEF)
	if err := s.UpdateMessageStatus(ctx, m.ID, "sent", &ack, 1); err != nil {
		t.Fatal(err)
	}
	if err := s.UpdateMessageStatus(ctx, m.ID, "delivered", nil, 2); err != nil {
		t.Fatal(err)
	}
	got, _ := s.MessageByID(ctx, m.ID)
	if got.Status != "delivered" || got.Attempt != 2 || got.AckCRC == nil || *got.AckCRC != 0xDEADBEEF {
		t.Errorf("%+v", got)
	}
	if _, err := s.MessageByID(ctx, 999); !errors.Is(err, ErrNotFound) {
		t.Errorf("missing message: %v", err)
	}
}

func TestUnreadCountsAreCountedPerUserAndIgnoreOutgoingAndCLIReplies(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	first := addMsg(t, s, "1", Message{Kind: "channel", Conversation: "7", Direction: "in", Text: "one"})
	addMsg(t, s, "2", Message{Kind: "channel", Conversation: "7", Direction: "in", Text: "two"})
	addMsg(t, s, "3", Message{Kind: "channel", Conversation: "7", Direction: "out", Text: "mine"})
	addMsg(t, s, "4", Message{Kind: "dm", Conversation: "c0ffee01", Direction: "in", Text: "cli reply", TxtType: 1})
	addMsg(t, s, "5", Message{Kind: "dm", Conversation: "b0b0cafe", Direction: "in", Text: "hello"})

	conv := func(user int64) map[string]Conversation {
		list, err := s.Conversations(ctx, user)
		if err != nil {
			t.Fatal(err)
		}
		out := map[string]Conversation{}
		for _, c := range list {
			out[c.Kind+":"+c.Conversation] = c
		}
		return out
	}
	u1, u2 := mustUser(t, s, "one", "viewer").ID, mustUser(t, s, "two", "viewer").ID
	c := conv(u1)
	if len(c) != 2 {
		t.Fatalf("a thread holding only CLI replies must not be listed: %+v", c)
	}
	if ch := c["channel:7"]; ch.Unread != 2 || ch.Count != 3 || ch.LastText != "mine" {
		t.Errorf("channel thread: %+v", ch)
	}
	if err := s.MarkRead(ctx, u1, "ch:7", first.ID); err != nil {
		t.Fatal(err)
	}
	if err := s.MarkRead(ctx, u1, "ch:7", 0); err != nil {
		t.Fatal(err)
	}
	if got := conv(u1)["channel:7"].Unread; got != 1 {
		t.Errorf("after reading the first: unread %d (and MarkRead must never move backwards)", got)
	}
	if got := conv(u2)["channel:7"].Unread; got != 2 {
		t.Errorf("another user's unread count changed: %d", got)
	}
	if err := s.MarkAllRead(ctx, u1); err != nil {
		t.Fatal(err)
	}
	for k, c := range conv(u1) {
		if c.Unread != 0 {
			t.Errorf("%s still unread after MarkAllRead: %d", k, c.Unread)
		}
	}
}

func TestInsertPacketFlagsRepeatsWithinTenMinutes(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	clock := fixedClock(t, time.UnixMilli(10_000_000_000))
	p := func() *Packet {
		return &Packet{ReceivedAt: clock.UnixMilli(), Raw: []byte{1, 2, 3}, Hash: "AB12", PayloadType: 4, Path: "aa", PathLen: 1}
	}
	_, dup, err := s.InsertPacket(ctx, p())
	if err != nil || dup {
		t.Fatalf("first copy: dup=%v err=%v", dup, err)
	}
	if _, dup, _ = s.InsertPacket(ctx, p()); !dup {
		t.Error("second copy not flagged")
	}
	*clock = clock.Add(11 * time.Minute)
	if _, dup, _ = s.InsertPacket(ctx, p()); dup {
		t.Error("a copy heard 11 minutes later is a new packet")
	}
	all, err := s.ListPackets(ctx, PacketFilter{Hash: "AB12"})
	if err != nil || len(all) != 3 {
		t.Fatalf("every reception is kept: %d %v", len(all), err)
	}
	if all[0].RawHex != "010203" {
		t.Errorf("raw hex: %q", all[0].RawHex)
	}
}

func TestPacketDecodeAndPurge(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	clock := fixedClock(t, time.UnixMilli(10_000_000_000))
	old, _, _ := s.InsertPacket(ctx, &Packet{ReceivedAt: clock.Add(-48 * time.Hour).UnixMilli(), Raw: []byte{1}, Hash: "old"})
	cur, _, _ := s.InsertPacket(ctx, &Packet{ReceivedAt: clock.UnixMilli(), Raw: []byte{2}, Hash: "cur"})
	msg := int64(5)
	if err := s.SetPacketDecoded(ctx, cur, "channel message", &msg); err != nil {
		t.Fatal(err)
	}
	got, err := s.PacketByID(ctx, cur)
	if err != nil || !got.Decrypted || got.Summary != "channel message" || got.MessageID == nil || *got.MessageID != 5 {
		t.Fatalf("%+v %v", got, err)
	}
	undecrypted, _ := s.ListPackets(ctx, PacketFilter{Undecrypted: true})
	if len(undecrypted) != 1 || undecrypted[0].ID != old {
		t.Errorf("undecrypted filter: %+v", undecrypted)
	}
	n, err := s.PurgePackets(ctx, clock.Add(-24*time.Hour))
	if err != nil || n != 1 {
		t.Fatalf("purged %d, %v", n, err)
	}
	if _, err := s.PacketByID(ctx, old); !errors.Is(err, ErrNotFound) {
		t.Errorf("old packet survived: %v", err)
	}
}
