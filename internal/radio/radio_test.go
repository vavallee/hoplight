// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package radio

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"encoding/hex"
	"log/slog"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/vavallee/hoplight/internal/config"
	"github.com/vavallee/hoplight/internal/events"
	"github.com/vavallee/hoplight/internal/meshcore/protocol"
	"github.com/vavallee/hoplight/internal/meshcore/sim"
	"github.com/vavallee/hoplight/internal/secretbox"
	"github.com/vavallee/hoplight/internal/store"
)

func eventually(t *testing.T, timeout time.Duration, what string, fn func() bool) {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for !fn() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

// logBuf collects service logs so the test can fail on logged errors.
type logBuf struct {
	mu sync.Mutex
	b  bytes.Buffer
}

func (l *logBuf) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.b.Write(p)
}

func (l *logBuf) lines(level string) []string {
	l.mu.Lock()
	defer l.mu.Unlock()
	var out []string
	for _, ln := range strings.Split(l.b.String(), "\n") {
		if strings.Contains(ln, "level="+level) {
			out = append(out, ln)
		}
	}
	return out
}

type fixture struct {
	svc *Service
	st  *store.Store
	sim *sim.Radio
	ctx context.Context
}

func startService(t *testing.T, o sim.Options) *fixture {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	box, err := secretbox.New(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(ctx, filepath.Join(t.TempDir(), "hoplight.db"), box)
	if err != nil {
		t.Fatal(err)
	}
	r := sim.New(o)
	logs := &logBuf{}
	log := slog.New(slog.NewTextHandler(logs, &slog.HandlerOptions{Level: slog.LevelDebug}))
	svc := New(config.RadioConfig{Transport: "sim", ClockSync: true, MaxHopKM: 200}, st, events.New(), log, r.Dial)
	done := make(chan struct{})
	go func() { svc.Run(ctx); close(done) }()
	t.Cleanup(func() {
		cancel()
		select {
		case <-done:
		case <-time.After(5 * time.Second):
			t.Error("service did not stop")
		}
		_ = st.Close()
		if len(logs.lines("INFO")) == 0 {
			t.Error("no service logs captured")
		}
		for _, ln := range logs.lines("WARN") {
			t.Log(ln)
		}
		for _, ln := range logs.lines("ERROR") {
			if !strings.Contains(ln, "context canceled") { // shutdown races are expected
				t.Error(ln)
			}
		}
	})
	eventually(t, 10*time.Second, "connected state", func() bool { return svc.State().State == StateConnected })
	return &fixture{svc: svc, st: st, sim: r, ctx: ctx}
}

// node returns the first simulated node matching fn, once HopLight has stored it
// as a contact. The simulator keeps adding contacts while it runs, and HopLight
// learns of each one from an asynchronous push, so a node the simulator already
// lists may not be in the store yet, most often when the machine is busy.
func (f *fixture) node(t *testing.T, fn func(sim.NodeInfo) bool) sim.NodeInfo {
	t.Helper()
	for _, n := range f.sim.Nodes() {
		if fn(n) {
			eventually(t, 5*time.Second, "simulated node "+keyHex(n)[:8]+" to be stored as a contact", func() bool {
				_, err := f.st.ContactByKey(f.ctx, keyHex(n))
				return err == nil
			})
			return n
		}
	}
	t.Fatal("no simulated node matches")
	return sim.NodeInfo{}
}

func keyHex(n sim.NodeInfo) string { return hex.EncodeToString(n.PublicKey[:]) }

func TestServiceWithSimulator(t *testing.T) {
	initial := sim.New(sim.Options{Seed: 3}).Nodes() // same seed → same network
	f := startService(t, sim.Options{Seed: 3, HopDelay: time.Millisecond, Traffic: true, TrafficInterval: 25 * time.Millisecond})
	ctx := f.ctx

	st := f.svc.State()
	if st.Device == nil || st.Device.FirmwareVerCode != 14 || st.Self == nil || st.Self.Name != "HopLight Sim" || st.Battery == nil {
		t.Fatalf("handshake state %+v", st)
	}

	t.Run("contacts synced", func(t *testing.T) {
		onRadio := true
		cs, err := f.st.ListContacts(ctx, store.ContactFilter{OnRadio: &onRadio})
		if err != nil {
			t.Fatal(err)
		}
		have := map[string]store.Contact{}
		for _, c := range cs {
			have[c.PublicKey] = c
		}
		stored := 0
		for _, n := range initial {
			if !n.Stored {
				continue
			}
			stored++
			c, ok := have[keyHex(n)]
			if !ok || c.Name != n.Name || c.Type != int(n.Type) {
				t.Fatalf("contact %s not synced (%+v)", n.Name, c)
			}
		}
		if stored < 10 {
			t.Fatalf("only %d stored contacts", stored)
		}
	})

	t.Run("channels synced", func(t *testing.T) {
		chs, err := f.st.ListChannels(ctx)
		if err != nil {
			t.Fatal(err)
		}
		slots := map[int]string{}
		for _, c := range chs {
			if c.RadioIndex != nil {
				slots[*c.RadioIndex] = c.Name
			}
		}
		if slots[0] != "Public" || slots[1] != "#test" || len(slots) != 2 {
			t.Fatalf("channel slots %v", slots)
		}
	})

	t.Run("stats sampled", func(t *testing.T) {
		eventually(t, 5*time.Second, "stats", func() bool {
			s := f.svc.LastStats()
			return s["core"] != nil && s["radio"] != nil && s["packets"] != nil
		})
		adv, err := f.svc.Advanced(ctx)
		if err != nil || adv["tuning"] == nil || adv["custom_vars"] == nil || adv["autoadd"] == nil || adv["battery"] == nil {
			t.Fatalf("advanced %v %v", adv, err)
		}
	})

	t.Run("radio signs with its own key", func(t *testing.T) {
		msg := bytes.Repeat([]byte("sign me "), 70) // several CMD_SIGN_DATA frames
		sig, err := f.svc.Sign(ctx, msg)
		if err != nil {
			t.Fatal(err)
		}
		pub := f.svc.State().Self.PublicKey
		if !ed25519.Verify(pub[:], msg, sig) {
			t.Fatal("signature does not verify against the radio's public key")
		}
	})

	t.Run("config", func(t *testing.T) {
		name, power := "Sim Base", 14
		if err := f.svc.ApplyConfig(ctx, Config{Name: &name, TxPower: &power}); err != nil {
			t.Fatal(err)
		}
		if s := f.svc.State().Self; s.Name != name || s.TxPower != 14 {
			t.Fatalf("self after config %+v", s)
		}
		if err := f.svc.SyncClock(ctx); err != nil {
			t.Fatal(err)
		}
	})

	t.Run("dm delivered", func(t *testing.T) {
		chat := f.node(t, func(n sim.NodeInfo) bool { return n.Stored && n.Type == protocol.AdvTypeChat })
		m, err := f.svc.SendDM(ctx, keyHex(chat), "hello from the test", 1)
		if err != nil {
			t.Fatal(err)
		}
		eventually(t, 5*time.Second, "dm delivered", func() bool {
			got, err := f.st.MessageByID(ctx, m.ID)
			return err == nil && got.Status == "delivered"
		})
	})

	t.Run("channel send", func(t *testing.T) {
		pub, err := f.st.ChannelByRadioIndex(ctx, 0)
		if err != nil {
			t.Fatal(err)
		}
		m, err := f.svc.SendChannel(ctx, pub.ID, "channel hello", 1)
		if err != nil || m.Status != "sent" || m.Direction != "out" {
			t.Fatalf("send channel %+v %v", m, err)
		}
		// A repeater echo of our own message bumps heard_count.
		eventually(t, 3*time.Second, "channel echo", func() bool {
			got, err := f.st.MessageByID(ctx, m.ID)
			return err == nil && got.HeardCount >= 2
		})
		// A channel not yet on the radio is loaded into a free slot.
		ch, err := f.svc.AddChannel(ctx, "#hoplight", "")
		if err != nil || ch.RadioIndex == nil || *ch.RadioIndex != 2 {
			t.Fatalf("add channel %+v %v", ch, err)
		}
		if _, err := f.svc.SendChannel(ctx, ch.ID, "on a new slot", 1); err != nil {
			t.Fatal(err)
		}
	})

	t.Run("remote admin", func(t *testing.T) {
		rep := f.node(t, func(n sim.NodeInfo) bool {
			return n.Stored && n.Type == protocol.AdvTypeRepeater && n.Neighbours > 0
		})
		key := keyHex(rep)
		lr, err := f.svc.Login(ctx, key, "password", false, true)
		if err != nil || !lr.OK || !lr.Admin || lr.Role != "admin" {
			t.Fatalf("login %+v %v", lr, err)
		}
		if lr, err := f.svc.Login(ctx, "", "", true, false); err == nil {
			t.Fatalf("login without key succeeded: %+v", lr)
		}
		stale := func(k string) {
			t.Helper()
			if _, err := f.st.DB.ExecContext(ctx, `UPDATE contacts SET last_seen = 1 WHERE public_key = ?`, k); err != nil {
				t.Fatal(err)
			}
		}
		wantHeard := func(k string) {
			t.Helper()
			if c, err := f.st.ContactByKey(ctx, k); err != nil || c.LastSeen <= 1 {
				t.Fatalf("not marked heard: %+v %v", c, err)
			}
		}
		stale(key)
		st, err := f.svc.Status(ctx, key)
		if err != nil || st.UptimeSecs == 0 || st.RxAirSecs == nil {
			t.Fatalf("status %+v %v", st, err)
		}
		wantHeard(key)
		tel, err := f.svc.Telemetry(ctx, key)
		if err != nil || len(tel) == 0 || tel[0].Name != "voltage" {
			t.Fatalf("telemetry %+v %v", tel, err)
		}
		nb, err := f.svc.Neighbours(ctx, key)
		if err != nil || len(nb) != rep.Neighbours {
			t.Fatalf("neighbours %d want %d (%v)", len(nb), rep.Neighbours, err)
		}
		acl, err := f.svc.ACL(ctx, key)
		if err != nil || len(acl) == 0 || acl[0].Role != "admin" {
			t.Fatalf("acl %+v %v", acl, err)
		}
		oi, err := f.svc.OwnerInfo(ctx, key)
		if err != nil || oi.Name != rep.Name {
			t.Fatalf("owner info %+v %v", oi, err)
		}
		reply, err := f.svc.RemoteCLI(ctx, key, "get name", 5*time.Second)
		if err != nil || reply != "> "+rep.Name {
			t.Fatalf("cli %q %v", reply, err)
		}
	})

	t.Run("trace and path discovery", func(t *testing.T) {
		direct := f.node(t, func(n sim.NodeInfo) bool { return n.Direct && n.Type == protocol.AdvTypeRepeater })
		if _, err := f.st.DB.ExecContext(ctx, `UPDATE contacts SET last_seen = 1 WHERE public_key = ?`, keyHex(direct)); err != nil {
			t.Fatal(err)
		}
		tr, err := f.svc.Trace(ctx, []string{hex.EncodeToString(direct.PublicKey[:4])}, 4, nil, nil)
		if err != nil || !tr.OK || len(tr.SNRs) != 2 || tr.ID == 0 {
			t.Fatalf("trace %+v %v", tr, err)
		}
		if c, err := f.st.ContactByKey(ctx, keyHex(direct)); err != nil || c.LastSeen <= 1 {
			t.Fatalf("traced relay not marked heard: %+v %v", c, err)
		}
		meta := TraceMeta{Target: keyHex(direct), Route: store.RouteDirect}
		if tr, err := f.svc.Trace(ctx, []string{hex.EncodeToString(direct.PublicKey[:4])}, 4, nil, nil, meta); err != nil || !tr.OK {
			t.Fatalf("trace with meta %+v %v", tr, err)
		}
		recs, err := f.st.ListTraces(ctx, 1, 0)
		if err != nil || len(recs) != 1 || recs[0].Target != keyHex(direct) || recs[0].Route != store.RouteDirect {
			t.Fatalf("stored trace %+v %v", recs, err)
		}
		if recs, _ := f.st.ListTraces(ctx, 2, 0); len(recs) != 2 || recs[1].Route != store.RouteUnknown || recs[1].Target != "" {
			t.Fatalf("trace without meta must stay unknown: %+v", recs)
		}
		far := f.node(t, func(n sim.NodeInfo) bool { return n.Stored && n.Hops >= 2 })
		pr, err := f.svc.DiscoverPath(ctx, keyHex(far))
		if err != nil {
			t.Fatal(err)
		}
		var want []string
		for _, b := range far.Path {
			want = append(want, hex.EncodeToString([]byte{b}))
		}
		if strings.Join(pr.OutPath, ",") != strings.Join(want, ",") || len(pr.InPath) != len(want) || pr.HashSize != 1 {
			t.Fatalf("path %+v want %v", pr, want)
		}
	})

	t.Run("node discover", func(t *testing.T) {
		var want int
		for _, n := range f.sim.Nodes() {
			if n.Direct && n.Type == protocol.AdvTypeRepeater {
				want++
			}
		}
		res, err := f.svc.DiscoverNeighbours(ctx, 1<<protocol.AdvTypeRepeater, 500*time.Millisecond)
		if err != nil || len(res) != want {
			t.Fatalf("discover %d results want %d (%v)", len(res), want, err)
		}
	})

	t.Run("background traffic", func(t *testing.T) {
		eventually(t, 10*time.Second, "decoded traffic", func() bool {
			pk, err := f.st.ListPackets(ctx, store.PacketFilter{Limit: 1000})
			if err != nil {
				return false
			}
			var adverts, decrypted int
			for _, p := range pk {
				if p.PayloadType == 4 && p.Decrypted {
					adverts++
				}
				if p.Decrypted {
					decrypted++
				}
				if p.PayloadType < 0 {
					t.Fatalf("unparseable packet stored: %s", p.Summary)
				}
			}
			if len(pk) < 30 || adverts < 3 || decrypted < 6 {
				return false
			}
			ms, err := f.st.ListMessages(ctx, store.MessageFilter{Kind: "channel", Limit: 500})
			if err != nil {
				return false
			}
			fromRX, fromQueue := false, false
			for _, m := range ms {
				if m.Direction != "in" {
					continue
				}
				if m.Path != "" || (m.PathLen != nil && *m.PathLen == 0 && m.RSSI != nil) {
					fromRX = true // decrypted from the RX log
				}
				if m.HeardCount >= 2 {
					fromQueue = true // also delivered via SYNC_NEXT_MESSAGE
				}
			}
			dms, _ := f.st.ListMessages(ctx, store.MessageFilter{Kind: "dm", Limit: 100})
			gotDM := false
			for _, m := range dms {
				if m.Direction == "in" && m.TxtType == 0 && m.SenderName != "" {
					gotDM = true
				}
			}
			return fromRX && fromQueue && gotDM
		})
	})

	t.Run("reconnect", func(t *testing.T) {
		before := f.svc.State().Reconnects
		f.svc.Reconnect()
		eventually(t, 10*time.Second, "reconnected", func() bool {
			s := f.svc.State()
			return s.State == StateConnected && s.Reconnects > before
		})
	})
}
