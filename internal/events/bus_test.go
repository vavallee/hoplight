// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package events

import "testing"

func TestPublishReachesEverySubscriberInOrder(t *testing.T) {
	b := New()
	a, c := b.Subscribe(4, nil), b.Subscribe(4, nil)
	b.Publish(MessageNew, "one")
	b.Publish(MessageNew, "two")
	for _, s := range []*Subscription{a, c} {
		e1, e2 := <-s.C, <-s.C
		if e1.Data != "one" || e2.Data != "two" || e2.Seq != e1.Seq+1 || e1.Type != MessageNew || e1.TS.IsZero() {
			t.Errorf("got %+v then %+v", e1, e2)
		}
	}
}

func TestSlowSubscriberDropsEventsWithoutBlockingOthers(t *testing.T) {
	b := New()
	slow, fast := b.Subscribe(1, nil), b.Subscribe(8, nil)
	for i := 0; i < 5; i++ {
		b.Publish(PacketRx, i)
	}
	if slow.Dropped.Load() != 4 || len(slow.C) != 1 {
		t.Errorf("slow: dropped %d, queued %d", slow.Dropped.Load(), len(slow.C))
	}
	if fast.Dropped.Load() != 0 || len(fast.C) != 5 {
		t.Errorf("fast: dropped %d, queued %d", fast.Dropped.Load(), len(fast.C))
	}
}

func TestFilterAndPermissionAreCarriedToTheSubscriber(t *testing.T) {
	b := New()
	admins := b.Subscribe(4, func(e Event) bool { return e.Perm == "" || e.Perm == "repeater:admin" })
	viewers := b.Subscribe(4, func(e Event) bool { return e.Perm == "" })
	b.PublishPerm(RepeaterCLIReply, "repeater:admin", "secret output")
	b.Publish(LogLine, "public")
	if len(admins.C) != 2 {
		t.Errorf("admin subscriber got %d events", len(admins.C))
	}
	if len(viewers.C) != 1 || (<-viewers.C).Data != "public" {
		t.Error("a restricted event reached a subscriber whose filter excludes it")
	}
	if viewers.Dropped.Load() != 0 {
		t.Error("filtered events must not count as dropped")
	}
}

func TestCloseStopsDeliveryAndIsIdempotent(t *testing.T) {
	b := New()
	s := b.Subscribe(1, nil)
	s.Close()
	s.Close()
	if _, ok := <-s.C; ok {
		t.Fatal("channel not closed")
	}
	b.Publish(LogLine, "after close")
}
