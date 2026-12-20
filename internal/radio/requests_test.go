// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package radio

import (
	"context"
	"encoding/hex"
	"errors"
	"testing"
	"time"

	"github.com/vavallee/hoplight/internal/events"
	"github.com/vavallee/hoplight/internal/meshcore/protocol"
	"github.com/vavallee/hoplight/internal/meshcore/sim"
	"github.com/vavallee/hoplight/internal/store"
)

// Every request sent to a node is logged with whether it was answered, the
// kinds the log counts as replies are the ones listed, and a trace and a
// neighbour snapshot carry the radio's spreading factor.
func TestRequestsAreRecordedAndSFStored(t *testing.T) {
	f := startService(t, sim.Options{Seed: 3, HopDelay: time.Millisecond})
	ctx := f.ctx
	rep := f.node(t, func(n sim.NodeInfo) bool {
		return n.Stored && n.Direct && n.Type == protocol.AdvTypeRepeater && n.Neighbours > 0
	})
	key := keyHex(rep)
	sf := int(f.svc.State().Self.SF)
	if sf < 5 || sf > 12 {
		t.Fatalf("simulated radio spreading factor %d", sf)
	}

	sub := f.svc.bus.Subscribe(64, func(e events.Event) bool { return e.Type == events.NodeRequest })
	defer sub.Close()
	if _, err := f.svc.Login(ctx, key, "password", false, false); err != nil {
		t.Fatal(err)
	}
	select {
	case e := <-sub.C:
		d, _ := e.Data.(map[string]any)
		if d["public_key"] != key || d["kind"] != store.ReplyLogin || d["answered"] != true {
			t.Fatalf("node.request %+v", d)
		}
	case <-time.After(time.Second):
		t.Fatal("no node.request event")
	}
	if _, err := f.svc.Status(ctx, key); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.OwnerInfo(ctx, key); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.ACL(ctx, key); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.RemoteCLI(ctx, key, "get name", 5*time.Second); err != nil {
		t.Fatal(err)
	}
	if _, err := f.svc.Neighbours(ctx, key); err != nil {
		t.Fatal(err)
	}
	// A trace names its target by prefix; it counts for that node.
	meta := TraceMeta{Target: hex.EncodeToString(rep.PublicKey[:4]), Route: store.RouteDirect}
	if _, err := f.svc.Trace(ctx, []string{hex.EncodeToString(rep.PublicKey[:4])}, 4, nil, nil, meta); err != nil {
		t.Fatal(err)
	}
	// A trace with no target belongs to no node.
	if _, err := f.svc.Trace(ctx, []string{hex.EncodeToString(rep.PublicKey[:4])}, 4, nil, nil); err != nil {
		t.Fatal(err)
	}

	sum, err := f.st.RequestSummaries(ctx, key)
	if err != nil {
		t.Fatal(err)
	}
	got := sum[key]
	if got == nil || len(got.Unanswered) != 0 {
		t.Fatalf("summary %+v", got)
	}
	for _, kind := range []string{store.ReplyLogin, store.ReplyStatus, store.ReplyOwner, store.ReplyACL, store.ReplyCLI, store.ReplyNeighbours, store.ReplyTrace} {
		if got.LastAnswered[kind] == 0 {
			t.Errorf("no answered %s request recorded: %v", kind, got.LastAnswered)
		}
	}
	if len(sum) != 1 {
		t.Errorf("requests logged for %d nodes", len(sum))
	}

	ns, err := f.st.NeighborHistory(ctx, key, 0)
	if err != nil || len(ns) == 0 {
		t.Fatalf("neighbours %v %v", ns, err)
	}
	for _, n := range ns {
		if n.SF == nil || *n.SF != sf {
			t.Fatalf("neighbour row sf %v, want %d", n.SF, sf)
		}
	}
	trs, err := f.st.ListTraces(ctx, 5, 0)
	if err != nil || len(trs) != 2 {
		t.Fatalf("traces %v %v", trs, err)
	}
	for _, tr := range trs {
		if tr.SF == nil || *tr.SF != sf {
			t.Fatalf("trace sf %v, want %d", tr.SF, sf)
		}
	}
}

func TestUnansweredRequestIsRecordedAndRefusedOnesAreNot(t *testing.T) {
	// With LossRate 1 a node three or more hops away never answers.
	f := startService(t, sim.Options{Seed: 3, HopDelay: time.Millisecond, LossRate: 1})
	ctx := f.ctx
	dead := f.node(t, func(n sim.NodeInfo) bool { return n.Stored && n.Hops >= 3 && n.Type == protocol.AdvTypeRepeater })
	key := keyHex(dead)
	short, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	if _, err := f.svc.Status(short, key); !errors.Is(err, ErrNoResponse) {
		t.Fatalf("status of an unreachable node: %v", err)
	}
	// A password longer than the protocol allows never reaches the air.
	if _, err := f.svc.Login(ctx, key, "0123456789abcdefg", false, false); err == nil {
		t.Fatal("over-long password accepted")
	}
	sum, _ := f.st.RequestSummaries(ctx, key)
	if sum[key] == nil || len(sum[key].Unanswered) != 1 || len(sum[key].LastAnswered) != 0 {
		t.Fatalf("summary %+v", sum[key])
	}
}

func TestTxStateReportsGapAndQueue(t *testing.T) {
	var p pacer
	ctx := context.Background()
	gap := 40 * time.Millisecond
	if st := p.state(gap); st.NextAllowedAt != nil || st.Queued != 0 || st.EstimatedWaitMS != 0 || st.Busy {
		t.Fatalf("idle pacer: %+v", st)
	}
	if err := p.wait(ctx, gap); err != nil {
		t.Fatal(err)
	}
	st := p.state(gap)
	if st.NextAllowedAt == nil || st.EstimatedWaitMS <= 0 || st.EstimatedWaitMS > gap.Milliseconds() || st.MinGapMS != gap.Milliseconds() {
		t.Fatalf("just after a transmission: %+v", st)
	}
	// Two waiters queue behind the slot.
	done := make(chan struct{}, 2)
	for range 2 {
		go func() { _ = p.wait(ctx, gap); done <- struct{}{} }()
	}
	eventually(t, time.Second, "two queued", func() bool { return p.state(gap).Queued == 2 })
	<-done
	<-done
	if st := p.state(gap); st.Queued != 0 {
		t.Fatalf("after the queue drained: %+v", st)
	}
	// A long gap makes a new non-patient request refuse.
	if err := p.wait(ctx, time.Hour); err != nil {
		t.Fatal(err)
	}
	// that wait took the slot at once; the next one sits an hour away
	if st := p.state(time.Hour); !st.Busy || st.EstimatedWaitMS < time.Hour.Milliseconds()-1000 {
		t.Fatalf("hour gap: %+v", st)
	}
}

func TestTxStateCountsUserRate(t *testing.T) {
	var p pacer
	now := time.Now()
	for range 3 {
		if err := p.admit(7, now); err != nil {
			t.Fatal(err)
		}
	}
	st := p.userState(7, now)
	if st.Limit != userTxPerMinute || st.Used != 3 {
		t.Fatalf("%+v", st)
	}
	if p.userState(8, now).Used != 0 || p.userState(7, now.Add(time.Minute)).Used != 0 {
		t.Fatal("other user or later minute counted")
	}
}
