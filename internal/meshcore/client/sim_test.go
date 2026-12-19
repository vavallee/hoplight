// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package client_test

import (
	"bytes"
	"context"
	"errors"
	"io"
	"log/slog"
	"testing"
	"time"

	"github.com/vavallee/hoplight/internal/meshcore/client"
	"github.com/vavallee/hoplight/internal/meshcore/protocol"
	"github.com/vavallee/hoplight/internal/meshcore/sim"
	"github.com/vavallee/hoplight/internal/meshcore/transport"
)

type rig struct {
	radio  *sim.Radio
	cli    *client.Client
	pushes chan []byte
}

func newRig(t *testing.T) *rig {
	t.Helper()
	radio := sim.New(sim.Options{Seed: 7, HopDelay: time.Millisecond})
	conn, err := radio.Dial(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	r := &rig{radio: radio, pushes: make(chan []byte, 256)}
	r.cli = client.New(conn, slog.New(slog.NewTextHandler(io.Discard, nil)), func(f []byte) {
		select {
		case r.pushes <- f:
		default:
		}
	})
	t.Cleanup(func() { _ = r.cli.Close() })
	if _, err := r.cli.Do(context.Background(), protocol.DeviceQuery(3)); err != nil {
		t.Fatal(err)
	}
	return r
}

func (r *rig) repeater(t *testing.T, direct bool) sim.NodeInfo {
	t.Helper()
	for _, n := range r.radio.Nodes() {
		if n.Type == protocol.AdvTypeRepeater && n.Direct == direct && n.Reachable {
			return n
		}
	}
	t.Fatal("no suitable repeater in the simulated mesh")
	return sim.NodeInfo{}
}

func TestDoReturnsTheRadiosReply(t *testing.T) {
	r := newRig(t)
	f, err := r.cli.Do(context.Background(), protocol.AppStart("test"))
	if err != nil {
		t.Fatal(err)
	}
	if err := client.Expect(f, protocol.RespSelfInfo); err != nil {
		t.Fatal(err)
	}
	info, err := protocol.ParseSelfInfo(f)
	if err != nil || info.Name != "HopLight Sim" {
		t.Fatalf("%+v %v", info, err)
	}
}

func TestExpectNamesTheUnexpectedCode(t *testing.T) {
	if err := client.Expect([]byte{protocol.RespOK}, protocol.RespOK); err != nil {
		t.Error(err)
	}
	if err := client.Expect([]byte{9}, protocol.RespOK); err == nil {
		t.Error("wrong code accepted")
	}
	if err := client.Expect(nil, protocol.RespOK); err == nil {
		t.Error("empty reply accepted")
	}
}

func TestDeviceErrorsAreReturnedAsTypedErrors(t *testing.T) {
	r := newRig(t)
	var de *protocol.DeviceError
	_, err := r.cli.Do(context.Background(), protocol.GetChannel(250))
	if !errors.As(err, &de) {
		t.Fatalf("got %v", err)
	}
	if _, err := r.cli.Do(context.Background(), protocol.GetStats(protocol.StatsCore)); err != nil {
		t.Errorf("the session must survive a device error: %v", err)
	}
}

func TestGetContactsReturnsEveryStoredNode(t *testing.T) {
	r := newRig(t)
	contacts, watermark, err := r.cli.GetContacts(context.Background(), 0)
	if err != nil {
		t.Fatal(err)
	}
	stored := 0
	for _, n := range r.radio.Nodes() {
		if n.Stored {
			stored++
		}
	}
	if len(contacts) != stored || stored == 0 {
		t.Fatalf("got %d contacts, simulator stores %d", len(contacts), stored)
	}
	again, _, err := r.cli.GetContacts(context.Background(), watermark)
	if err != nil || len(again) != 0 {
		t.Errorf("nothing changed since the watermark, got %d (%v)", len(again), err)
	}
}

func TestOversizedFrameIsRefusedWithoutEndingTheSession(t *testing.T) {
	r := newRig(t)
	_, err := r.cli.Do(context.Background(), make([]byte, transport.MaxFrame+1))
	if !errors.Is(err, transport.ErrFrameTooLarge) {
		t.Fatalf("got %v", err)
	}
	if r.cli.Err() != nil {
		t.Fatalf("session ended: %v", r.cli.Err())
	}
	if _, err := r.cli.Do(context.Background(), protocol.GetStats(protocol.StatsCore)); err != nil {
		t.Errorf("session unusable after an oversized frame: %v", err)
	}
}

func TestCloseEndsTheSessionAndFailsLaterCommands(t *testing.T) {
	r := newRig(t)
	if r.cli.Err() != nil {
		t.Fatal("a live session reports an error")
	}
	_ = r.cli.Close()
	select {
	case <-r.cli.Done():
	case <-time.After(time.Second):
		t.Fatal("Done not closed")
	}
	if !errors.Is(r.cli.Err(), client.ErrClosed) {
		t.Errorf("Err = %v", r.cli.Err())
	}
	if _, err := r.cli.Do(context.Background(), protocol.GetStats(0)); !errors.Is(err, client.ErrClosed) {
		t.Errorf("Do after Close: %v", err)
	}
}

func TestLastRxAdvancesWithTraffic(t *testing.T) {
	r := newRig(t)
	before := r.cli.LastRx()
	time.Sleep(5 * time.Millisecond)
	if _, err := r.cli.Do(context.Background(), protocol.GetStats(protocol.StatsCore)); err != nil {
		t.Fatal(err)
	}
	if !r.cli.LastRx().After(before) {
		t.Error("LastRx did not move")
	}
}

func TestTraceThroughADirectRepeater(t *testing.T) {
	r := newRig(t)
	rep := r.repeater(t, true)
	td, sent, err := r.cli.Trace(context.Background(), 0xC0FFEE, 0, 1, rep.PublicKey[:1])
	if err != nil {
		t.Fatal(err)
	}
	if td.Tag != 0xC0FFEE || sent.Tag != 0xC0FFEE || len(td.Hops) != 1 || len(td.SNRs) != 2 {
		t.Fatalf("%+v %+v", td, sent)
	}
}

func TestTraceRejectsABadPathBeforeSendingAnything(t *testing.T) {
	r := newRig(t)
	if _, _, err := r.cli.Trace(context.Background(), 1, 0, 3, []byte{1}); err == nil {
		t.Fatal("hash size 3 accepted")
	}
	if r.cli.Err() != nil {
		t.Error("a refused trace ended the session")
	}
}

func TestTraceHonoursCancellation(t *testing.T) {
	r := newRig(t)
	var silent byte = 0xEE
	known := map[byte]bool{}
	for _, n := range r.radio.Nodes() {
		known[n.PublicKey[0]] = true
	}
	for known[silent] {
		silent--
	}
	ctx, cancel := context.WithTimeout(context.Background(), 100*time.Millisecond)
	defer cancel()
	if _, _, err := r.cli.Trace(ctx, 5, 0, 1, []byte{silent}); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("got %v", err)
	}
}

func TestMeshRequestMatchesTheReplyToItsOwnRequest(t *testing.T) {
	r := newRig(t)
	rep := r.repeater(t, true)
	pub := rep.PublicKey
	reply, sent, err := r.cli.MeshRequest(context.Background(), protocol.SendLogin(pub, "password"), func(_ *protocol.Sent, p []byte) bool {
		return p[0] == protocol.PushLoginSuccess && bytes.Equal(p[2:8], pub[:6])
	}, 1)
	if err != nil {
		t.Fatal(err)
	}
	login, err := protocol.ParseLogin(reply)
	if err != nil || !login.OK || !login.IsAdmin || sent == nil {
		t.Fatalf("%+v %v", login, err)
	}
}

func TestWithRequestLockRunsStepsBackToBack(t *testing.T) {
	r := newRig(t)
	rep := r.repeater(t, true)
	pub := rep.PublicKey
	calls := 0
	err := r.cli.WithRequestLock(func(req func(context.Context, []byte, func(*protocol.Sent, []byte) bool, float64) ([]byte, *protocol.Sent, error)) error {
		for i := 0; i < 2; i++ {
			if _, _, err := req(context.Background(), protocol.SendLogin(pub, "password"), func(_ *protocol.Sent, p []byte) bool {
				return p[0] == protocol.PushLoginSuccess
			}, 1); err != nil {
				return err
			}
			calls++
		}
		return nil
	})
	if err != nil || calls != 2 {
		t.Fatalf("calls=%d err=%v", calls, err)
	}
}

func TestWaitPushTimesOutAndWaiterCanBeCancelled(t *testing.T) {
	r := newRig(t)
	never := func([]byte) bool { return false }
	if _, err := r.cli.WaitPush(context.Background(), never, 20*time.Millisecond); !errors.Is(err, client.ErrTimeout) {
		t.Errorf("WaitPush: %v", err)
	}
	wait, cancel := r.cli.Waiter(never)
	cancel()
	if _, err := wait(context.Background(), 20*time.Millisecond); !errors.Is(err, client.ErrTimeout) {
		t.Errorf("Waiter: %v", err)
	}
	ctx, stop := context.WithCancel(context.Background())
	stop()
	if _, err := r.cli.WaitPush(ctx, never, time.Second); !errors.Is(err, context.Canceled) {
		t.Errorf("cancelled WaitPush: %v", err)
	}
}

func TestWaitPushAfterSendsTheCommandThenWaits(t *testing.T) {
	r := newRig(t)
	f, err := r.cli.WaitPushAfter(context.Background(), protocol.SelfTelemetryReq(), func(f []byte) bool {
		return f[0] == protocol.PushTelemetryResponse
	}, 2*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	if f[0] != protocol.PushTelemetryResponse {
		t.Fatalf("% x", f)
	}
}

func TestPushHandlerSeesUnsolicitedFrames(t *testing.T) {
	r := newRig(t)
	rep := r.repeater(t, true)
	if _, err := r.cli.Do(context.Background(), protocol.SendLogin(rep.PublicKey, "password")); err != nil {
		t.Fatal(err)
	}
	select {
	case f := <-r.pushes:
		if !protocol.IsPush(f[0]) {
			t.Errorf("handler got a non-push frame % x", f)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("no push reached the handler")
	}
}
