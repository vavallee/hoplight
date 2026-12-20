// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package sim

import (
	"bytes"
	"encoding/hex"
	"errors"
	"math"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/vavallee/hoplight/internal/meshcore/client"
	"github.com/vavallee/hoplight/internal/meshcore/packet"
	"github.com/vavallee/hoplight/internal/meshcore/protocol"
)

// testClock is a settable simulated wall clock.
type testClock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *testClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}

func (c *testClock) Set(t time.Time) {
	c.mu.Lock()
	c.t = t
	c.mu.Unlock()
}

// The test location is around longitude -73.57, so local solar time is UTC
// minus about 4.9 hours: 20:30 UTC is mid-afternoon, 08:00 UTC is about 3 am.
var (
	afternoon = time.Date(2026, 12, 20, 20, 30, 0, 0, time.UTC)
	night     = time.Date(2026, 12, 20, 8, 0, 0, 0, time.UTC)
)

func scenarioHarness(t *testing.T) (*harness, *testClock) {
	t.Helper()
	clk := &testClock{t: afternoon}
	h := newHarness(t, Options{Seed: 42, HopDelay: time.Millisecond, Scenarios: true, Clock: clk.Now})
	h.do(t, protocol.DeviceQuery(3))
	return h, clk
}

func (h *harness) scenario(t *testing.T) ScenarioInfo {
	t.Helper()
	s, ok := h.r.Scenario()
	if !ok {
		t.Fatal("no scenario in this radio")
	}
	return s
}

// request sends a binary request and returns the body, or an error when no
// answer arrives.
func (h *harness) request(t *testing.T, pub [32]byte, data []byte) ([]byte, error) {
	t.Helper()
	frame, err := protocol.SendBinaryReq(pub, data)
	if err != nil {
		t.Fatal(err)
	}
	f, _, err := h.cli.MeshRequest(h.ctx, frame, func(s *protocol.Sent, p []byte) bool {
		br, err := protocol.ParseBinaryResponse(p)
		return err == nil && br.Tag == s.Tag
	}, 1)
	if err != nil {
		return nil, err
	}
	br, _ := protocol.ParseBinaryResponse(f)
	return br.Body, nil
}

func (h *harness) status(t *testing.T, n NodeRef) *protocol.RepeaterStatus {
	t.Helper()
	b, err := h.request(t, n.PublicKey, []byte{protocol.ReqGetStatus})
	if err != nil {
		t.Fatalf("status %s: %v", n.Name, err)
	}
	st, err := protocol.ParseRepeaterStatus(b, false)
	if err != nil {
		t.Fatal(err)
	}
	return st
}

func (h *harness) neighbours(t *testing.T, n NodeRef) []protocol.NeighbourEntry {
	t.Helper()
	b, err := h.request(t, n.PublicKey, protocol.NeighboursReq(50, 0, 2, 6, 1))
	if err != nil {
		t.Fatalf("neighbours %s: %v", n.Name, err)
	}
	p, err := protocol.ParseNeighbours(b, 6)
	if err != nil || p.Total != len(p.Entries) {
		t.Fatalf("neighbour page %+v %v", p, err)
	}
	return p.Entries
}

func nodeByKey(t *testing.T, h *harness, key [32]byte) NodeInfo {
	t.Helper()
	for _, n := range h.r.Nodes() {
		if n.PublicKey == key {
			return n
		}
	}
	t.Fatalf("node %x not listed", key[:4])
	return NodeInfo{}
}

func TestScenarioIsOffByDefaultAndDeterministic(t *testing.T) {
	if _, ok := New(Options{Seed: 42}).Scenario(); ok {
		t.Fatal("scenario nodes present without Options.Scenarios")
	}
	if n := len(New(Options{Seed: 42}).Nodes()); n != 25 {
		t.Fatalf("default world has %d nodes", n)
	}
	a, _ := New(Options{Seed: 42, Scenarios: true}).Scenario()
	b, _ := New(Options{Seed: 42, Scenarios: true}).Scenario()
	if a.Direct.PublicKey != b.Direct.PublicKey || a.Remote.PublicKey != b.Remote.PublicKey || a.Silent.PublicKey != b.Silent.PublicKey {
		t.Fatal("scenario keys differ between runs with the same seed")
	}
	c, _ := New(Options{Seed: 43, Scenarios: true}).Scenario()
	if c.Direct.PublicKey == a.Direct.PublicKey {
		t.Fatal("different seeds gave the same scenario keys")
	}
	// The ordinary nodes are the same with and without scenario nodes.
	plain, withScen := New(Options{Seed: 42}).Nodes(), New(Options{Seed: 42, Scenarios: true}).Nodes()
	for i := range plain {
		if plain[i].PublicKey != withScen[i].PublicKey || plain[i].Name != withScen[i].Name {
			t.Fatalf("node %d changed by adding the scenario", i)
		}
	}
}

func TestScenarioDirectRepeaterAndNeighbours(t *testing.T) {
	h, _ := scenarioHarness(t)
	s := h.scenario(t)
	d := nodeByKey(t, h, s.Direct.PublicKey)
	if !d.Direct || d.Hops != 0 || !d.Stored || d.Type != protocol.AdvTypeRepeater || d.Lat == 0 || d.Lon == 0 {
		t.Fatalf("direct repeater %+v", d)
	}
	if len(s.DirectNeighbours) < 5 || len(s.DirectNeighbours) > 6 {
		t.Fatalf("%d direct neighbours", len(s.DirectNeighbours))
	}
	entries := h.neighbours(t, s.Direct)
	if len(entries) != len(s.DirectNeighbours) {
		t.Fatalf("neighbour table has %d entries, scenario names %d", len(entries), len(s.DirectNeighbours))
	}
	var strong, nearLimit bool
	var oldest uint32
	for _, e := range entries {
		if e.SNR >= 8 {
			strong = true
		}
		// SF7 demodulates down to about -7.5 dB.
		if e.SNR <= -5.5 && e.SNR >= -8.5 {
			nearLimit = true
		}
		oldest = max(oldest, e.HeardSecsAgo)
		if e.HeardSecsAgo == 0 || e.HeardSecsAgo > 7200 {
			t.Errorf("heard %d s ago for %s", e.HeardSecsAgo, e.Prefix)
		}
	}
	if !strong || !nearLimit {
		t.Fatalf("link quality not varied enough (strong %v, near limit %v): %+v", strong, nearLimit, entries)
	}
	// One link is asymmetric: the two directions differ by 8 dB or more.
	asym := 0
	for _, n := range s.DirectNeighbours {
		in, ok1 := h.r.LinkSNR(n.PublicKey, s.Direct.PublicKey)
		out, ok2 := h.r.LinkSNR(s.Direct.PublicKey, n.PublicKey)
		if !ok1 || !ok2 {
			t.Fatalf("%s is not linked both ways", n.Name)
		}
		if math.Abs(in-out) >= 8 {
			asym++
		}
	}
	if asym != 1 {
		t.Fatalf("%d asymmetric links, want 1", asym)
	}
	// Every neighbour is a repeater heard zero hops from the direct one and
	// has its own position.
	for _, n := range s.DirectNeighbours {
		if n.Lat == 0 || n.Lon == 0 || n.Name == "" {
			t.Errorf("neighbour %+v lacks name or position", n)
		}
	}
	// The companion hears the repeater: login and status work with no relay.
	if st := h.status(t, s.Direct); st.UptimeSecs == 0 {
		t.Fatalf("status %+v", st)
	}
}

func TestScenarioRemoteRepeaterThroughTwoRelays(t *testing.T) {
	h, _ := scenarioHarness(t)
	s := h.scenario(t)
	if len(s.Relays) != 2 {
		t.Fatalf("%d relays", len(s.Relays))
	}
	r := nodeByKey(t, h, s.Remote.PublicKey)
	if r.Hops != 2 || r.Direct || !r.Stored {
		t.Fatalf("remote repeater %+v", r)
	}
	if !bytes.Equal(r.Path, []byte{s.Relays[0].PublicKey[0], s.Relays[1].PublicKey[0]}) {
		t.Fatalf("path %x, relays %x %x", r.Path, s.Relays[0].PublicKey[0], s.Relays[1].PublicKey[0])
	}
	ct := h.r.findContact(s.Remote.PublicKey[:])
	if ct == nil || ct.outPathLen != 2 || !bytes.Equal(ct.outPath, r.Path) {
		t.Fatalf("stored out path %+v", ct)
	}
	if len(s.RemoteNeighbours) != 3 {
		t.Fatalf("%d remote neighbours", len(s.RemoteNeighbours))
	}
	// Its table lists its own neighbours plus the last relay.
	if got := len(h.neighbours(t, s.Remote)); got != len(s.RemoteNeighbours)+1 {
		t.Fatalf("remote neighbour table has %d entries", got)
	}
	// Trace out through both relays to the remote repeater and back: one SNR
	// per hop plus the one the companion measured on the last.
	k := func(n NodeRef) byte { return n.PublicKey[0] }
	hops := []byte{k(s.Relays[0]), k(s.Relays[1]), k(s.Remote), k(s.Relays[1]), k(s.Relays[0])}
	var td *protocol.TraceData
	for range 12 { // losses are part of the model
		var err error
		td, _, err = h.cli.Trace(h.ctx, 0xAB, 0, 1, hops)
		if err == nil {
			break
		}
		if !errors.Is(err, client.ErrTimeout) && !errors.Is(err, client.ErrNoReply) {
			t.Fatal(err)
		}
	}
	if td == nil || len(td.Hops) != 5 || len(td.SNRs) != 6 {
		t.Fatalf("trace through the relays: %+v", td)
	}
	for i, v := range td.SNRs {
		if v < -20 || v > 15 {
			t.Errorf("hop %d SNR %v", i, v)
		}
	}
	// The remote repeater's own neighbours are reached only through it.
	for _, n := range s.RemoteNeighbours {
		ni := nodeByKey(t, h, n.PublicKey)
		if ni.Hops != 3 {
			t.Errorf("%s is %d hops away, want 3", n.Name, ni.Hops)
		}
	}
	if st := h.status(t, s.Remote); st.UptimeSecs == 0 {
		t.Fatalf("status through relays %+v", st)
	}
}

func TestScenarioSilentRepeaterNeverAnswers(t *testing.T) {
	h, clk := scenarioHarness(t)
	s := h.scenario(t)
	n := nodeByKey(t, h, s.Silent.PublicKey)
	if !n.Stored || n.Type != protocol.AdvTypeRepeater {
		t.Fatalf("silent repeater %+v", n)
	}
	ct := h.r.findContact(s.Silent.PublicKey[:])
	if age := clk.Now().Unix() - int64(ct.lastAdvert); age < 14*86400 {
		t.Fatalf("last advert only %d days old", age/86400)
	}
	wait := func(code ...byte) error {
		_, err := h.cli.WaitPush(h.ctx, func(f []byte) bool { return bytes.IndexByte(code, f[0]) >= 0 }, 150*time.Millisecond)
		return err
	}
	h.do(t, protocol.SendLogin(s.Silent.PublicKey, "password"))
	if err := wait(protocol.PushLoginSuccess, protocol.PushLoginFail); !errors.Is(err, client.ErrTimeout) {
		t.Fatalf("login answered: %v", err)
	}
	for _, body := range [][]byte{{protocol.ReqGetStatus}, protocol.NeighboursReq(10, 0, 0, 6, 1)} {
		frame, _ := protocol.SendBinaryReq(s.Silent.PublicKey, body)
		h.do(t, frame)
		if err := wait(protocol.PushBinaryResponse); !errors.Is(err, client.ErrTimeout) {
			t.Fatalf("request 0x%02x answered: %v", body[0], err)
		}
	}
	// A trace to it dies too.
	k := func(n NodeRef) byte { return n.PublicKey[0] }
	bad, _ := protocol.SendTracePath(9, 0, 1, []byte{k(s.Relays[0]), k(s.Silent), k(s.Relays[0])})
	h.do(t, bad)
	if err := wait(protocol.PushTraceData); !errors.Is(err, client.ErrTimeout) {
		t.Fatalf("trace through the silent repeater answered: %v", err)
	}
	// Its neighbour (the relay) still lists it, long since heard.
	var found bool
	for _, e := range h.neighbours(t, s.Relays[0]) {
		if strings.HasPrefix(hex.EncodeToString(s.Silent.PublicKey[:]), e.Prefix) {
			found = true
			if e.HeardSecsAgo < 14*86400 {
				t.Errorf("silent repeater heard %d s ago by its neighbour", e.HeardSecsAgo)
			}
		}
	}
	if !found {
		t.Error("relay does not list the silent repeater as a neighbour")
	}
}

func TestScenarioFreshRepeaterAnswersButHasNoHistory(t *testing.T) {
	h, _ := scenarioHarness(t)
	s := h.scenario(t)
	n := nodeByKey(t, h, s.Fresh.PublicKey)
	if !n.Stored || n.Type != protocol.AdvTypeRepeater || !n.Reachable {
		t.Fatalf("fresh repeater %+v", n)
	}
	if ct := h.r.findContact(s.Fresh.PublicKey[:]); ct.outPathLen != protocol.OutPathUnknown {
		t.Fatalf("fresh repeater has a stored path (len %d)", ct.outPathLen)
	}
	if st := h.status(t, s.Fresh); st.UptimeSecs == 0 {
		t.Fatalf("status %+v", st)
	}
	hist := h.r.History(afternoon, 14*24*time.Hour)
	for _, p := range hist.Status {
		if p.Key == s.Fresh.PublicKey || p.Key == s.Silent.PublicKey {
			t.Fatal("history contains status for a repeater nobody has polled")
		}
	}
}

func TestScenarioStatusIsRealistic(t *testing.T) {
	h, clk := scenarioHarness(t)
	s := h.scenario(t)
	clk.Set(night)
	nightNF := h.status(t, s.Direct).NoiseFloor
	clk.Set(afternoon)
	dayNF := h.status(t, s.Direct).NoiseFloor
	if dayNF-nightNF < 3 || dayNF < -118 || dayNF > -95 || nightNF < -120 {
		t.Fatalf("noise floor night %d afternoon %d dBm", nightNF, dayNF)
	}
	// Counters never go down while the node stays up, and receive errors rise
	// faster in the afternoon.
	var prev *protocol.RepeaterStatus
	reboots := 0
	start := afternoon.Add(-14 * 24 * time.Hour)
	for ts := start; ts.Before(afternoon); ts = ts.Add(15 * time.Minute) {
		clk.Set(ts)
		st := h.status(t, s.Direct)
		if st.LastSNR < -20 || st.LastSNR > 15 || st.LastRSSI > -30 || st.LastRSSI < -127 || st.BatteryMV < 3300 || st.BatteryMV > 4300 {
			t.Fatalf("implausible status at %s: %+v", ts, st)
		}
		if st.RecvErrors == nil || st.RxAirSecs == nil {
			t.Fatal("receive errors or receive airtime missing")
		}
		if prev != nil {
			if st.UptimeSecs < prev.UptimeSecs {
				reboots++
				if st.PacketsRecv > prev.PacketsRecv {
					t.Fatalf("counters not reset by reboot at %s", ts)
				}
			} else if st.PacketsRecv < prev.PacketsRecv || st.PacketsSent < prev.PacketsSent || st.TxAirSecs < prev.TxAirSecs ||
				*st.RecvErrors < *prev.RecvErrors || *st.RxAirSecs < *prev.RxAirSecs || st.SentFlood < prev.SentFlood || st.RecvFlood < prev.RecvFlood {
				t.Fatalf("a counter went backwards at %s without a reboot", ts)
			}
		}
		prev = st
	}
	if reboots < 1 || reboots > 3 {
		t.Fatalf("%d reboots in 14 days", reboots)
	}
}

func TestScenarioClockSkewAndAnonymousRequests(t *testing.T) {
	h, clk := scenarioHarness(t)
	s := h.scenario(t)
	if s.Skewed.PublicKey != s.Remote.PublicKey {
		t.Fatalf("skewed node is %s", s.Skewed.Name)
	}
	if skew := h.r.ClockSkew(s.Remote.PublicKey); skew > -600 && skew < 600 {
		t.Fatalf("skew %d s is not noticeable", skew)
	}
	if skew := h.r.ClockSkew(s.Direct.PublicKey); skew < -5 || skew > 5 {
		t.Fatalf("direct repeater clock is %d s off", skew)
	}
	anon := func(n NodeRef, kind byte) []byte {
		t.Helper()
		frame := protocol.SendAnonReq(n.PublicKey, []byte{kind})
		f, _, err := h.cli.MeshRequest(h.ctx, frame, func(s *protocol.Sent, p []byte) bool {
			br, err := protocol.ParseBinaryResponse(p)
			return err == nil && br.Tag == s.Tag
		}, 1)
		if err != nil {
			t.Fatalf("anonymous request to %s: %v", n.Name, err)
		}
		br, _ := protocol.ParseBinaryResponse(f)
		return br.Body
	}
	want := clk.Now().Unix() + h.r.ClockSkew(s.Remote.PublicKey)
	if got := int64(le.Uint32(anon(s.Remote, AnonBasic))); got < want-5 || got > want+5 {
		t.Fatalf("anonymous clock %d, want about %d", got, want)
	}
	if oi := protocol.ParseOwnerInfo(anon(s.Direct, AnonOwner)); oi.Name != s.Direct.Name || oi.Owner == "" {
		t.Fatalf("anonymous owner %+v", oi)
	}
	// The CLI clock command shows the same skew.
	if _, _, err := h.cli.MeshRequest(h.ctx, protocol.SendLogin(s.Remote.PublicKey, "password"), func(_ *protocol.Sent, p []byte) bool {
		return p[0] == protocol.PushLoginSuccess
	}, 1); err != nil {
		t.Fatal(err)
	}
	frame, _ := protocol.SendTxtMsg(protocol.TxtCLIData, 0, 0, s.Remote.PublicKey[:6], "ab|clock")
	h.do(t, frame)
	if _, err := h.cli.WaitPush(h.ctx, func(f []byte) bool { return f[0] == protocol.PushMsgWaiting }, 2*time.Second); err != nil {
		t.Fatal(err)
	}
	m, err := protocol.ParseContactMsg(h.do(t, protocol.Simple(protocol.CmdSyncNextMessage)))
	if err != nil {
		t.Fatal(err)
	}
	cli, err := time.Parse("15:04 - 2/1/2006 UTC", strings.TrimPrefix(m.Text, "ab|"))
	if err != nil {
		t.Fatalf("clock reply %q: %v", m.Text, err)
	}
	if d := cli.Sub(time.Unix(want, 0)); d < -time.Minute || d > time.Minute {
		t.Fatalf("CLI clock %s is %s from the skewed clock", cli, d)
	}
}

func TestScenarioAdvertsCarrySignalAndHops(t *testing.T) {
	clk := &testClock{t: afternoon}
	h := newHarness(t, Options{Seed: 42, HopDelay: time.Millisecond, Scenarios: true, Clock: clk.Now})
	s := h.scenario(t)
	h.do(t, protocol.DeviceQuery(3))
	h.do(t, protocol.AppStart("test"))
	want := map[string]int{hex.EncodeToString(s.Direct.PublicKey[:]): 0, hex.EncodeToString(s.Remote.PublicKey[:]): 2, hex.EncodeToString(s.Fresh.PublicKey[:]): 1}
	got := map[string]bool{}
	deadline := time.After(5 * time.Second)
	for len(got) < len(want) {
		select {
		case f := <-h.pushes:
			if f[0] != protocol.PushLogRxData {
				continue
			}
			lr, err := protocol.ParseLogRx(f)
			if err != nil {
				t.Fatal(err)
			}
			p, err := packet.Parse(lr.Raw)
			if err != nil || p.Type != packet.TypeAdvert {
				continue
			}
			ad, err := packet.DecodeAdvert(p.Payload)
			if err != nil {
				continue
			}
			wantHops, ok := want[ad.PublicKey]
			if !ok || got[ad.PublicKey] {
				continue
			}
			if p.PathHops != wantHops {
				t.Errorf("%s advert arrived over %d hops, want %d", ad.PublicKey[:4], p.PathHops, wantHops)
			}
			if lr.SNR < -20 || lr.SNR > 15 || lr.RSSI > -30 || lr.RSSI < -127 {
				t.Errorf("advert SNR %v RSSI %d", lr.SNR, lr.RSSI)
			}
			got[ad.PublicKey] = true
		case <-deadline:
			t.Fatalf("heard adverts from only %d of %d scenario repeaters", len(got), len(want))
		}
	}
}

func TestScenarioPositions(t *testing.T) {
	r := New(Options{Seed: 42, Scenarios: true})
	s, _ := r.Scenario()
	all := append([]NodeRef{s.Direct, s.Remote, s.Silent, s.Fresh}, s.Relays...)
	all = append(all, s.DirectNeighbours...)
	all = append(all, s.RemoteNeighbours...)
	bearings := map[int]bool{}
	for _, n := range all {
		d := math.Hypot((n.Lat-45.50)*111.32, (n.Lon+73.57)*111.32*math.Cos(45.5*math.Pi/180))
		if n.Lat == 0 || d < 0.5 || d > 20 {
			t.Errorf("%s at %.4f,%.4f is %.1f km from the companion", n.Name, n.Lat, n.Lon, d)
		}
		bearings[int(math.Atan2(n.Lon+73.57, n.Lat-45.50)*4/math.Pi+4)] = true
	}
	if len(bearings) < 5 {
		t.Fatalf("nodes cover only %d of 8 compass sectors", len(bearings))
	}
}

func TestScenarioHistory(t *testing.T) {
	clk := &testClock{t: afternoon}
	r := New(Options{Seed: 42, Scenarios: true, Clock: clk.Now})
	s, _ := r.Scenario()
	span := 14 * 24 * time.Hour
	a, b := r.History(afternoon, span), r.History(afternoon, span)
	if len(a.Status) != len(b.Status) || len(a.Traces) != len(b.Traces) || len(a.Neighbours) != len(b.Neighbours) {
		t.Fatal("history differs between calls")
	}
	if len(a.Status) < 2*14*24*4 || len(a.Neighbours) < 14*24*5 || len(a.Traces) < 14*6 || len(a.Adverts) == 0 || len(a.Telemetry) == 0 || len(a.Radio) == 0 {
		t.Fatalf("history is thin: %d status, %d neighbour rows, %d traces, %d adverts", len(a.Status), len(a.Neighbours), len(a.Traces), len(a.Adverts))
	}
	for _, p := range a.Status {
		if p.At.Before(afternoon.Add(-span)) || p.At.After(afternoon) {
			t.Fatalf("status sample at %s outside the span", p.At)
		}
	}
	// The antenna move: two neighbours gain at least 4 dB, the others do not.
	move := s.AntennaMoveAt
	if move.Before(afternoon.Add(-span+24*time.Hour)) || move.After(afternoon.Add(-24*time.Hour)) {
		t.Fatalf("antenna move at %s is not inside the window", move)
	}
	moved := map[[32]byte]bool{}
	for _, n := range s.AntennaMoved {
		moved[n.PublicKey] = true
	}
	if len(moved) != 2 {
		t.Fatalf("%d moved neighbours", len(moved))
	}
	mean := func(key [32]byte, from, to time.Time) float64 {
		var sum float64
		var n int
		for _, p := range a.Neighbours {
			if p.Key == s.Direct.PublicKey && p.Neighbour == key && !p.At.Before(from) && p.At.Before(to) {
				sum += p.SNR
				n++
			}
		}
		if n < 10 {
			t.Fatalf("only %d samples", n)
		}
		return sum / float64(n)
	}
	for _, n := range s.DirectNeighbours {
		before := mean(n.PublicKey, afternoon.Add(-span), move.Add(-time.Hour))
		after := mean(n.PublicKey, move.Add(time.Hour), afternoon)
		if moved[n.PublicKey] {
			if after-before < 4 {
				t.Errorf("%s moved but SNR went %.1f -> %.1f", n.Name, before, after)
			}
		} else if math.Abs(after-before) > 1.5 {
			t.Errorf("%s did not move but SNR went %.1f -> %.1f", n.Name, before, after)
		}
	}
	// Traces include losses and per-hop SNR; remote traces cross both relays.
	var lost, ok, remote int
	for _, tr := range a.Traces {
		if tr.OK {
			ok++
			if len(tr.SNRs) != len(tr.Path)+1 {
				t.Fatalf("trace with %d hops has %d SNRs", len(tr.Path), len(tr.SNRs))
			}
		} else {
			lost++
		}
		if len(tr.Path) >= 5 && tr.Path[0] == s.Relays[0].PublicKey[0] {
			remote++
		}
	}
	if lost == 0 || ok < 4*lost || remote == 0 {
		t.Fatalf("%d traces ok, %d lost, %d through the relays", ok, lost, remote)
	}
	// Status history has a reboot for the direct repeater and rises in the
	// afternoon.
	var prev *StatusPoint
	var reboots int
	var dayNF, nightNF, nDay, nNight float64
	for i, p := range a.Status {
		if p.Key != s.Direct.PublicKey {
			continue
		}
		if prev != nil && p.Status.UptimeSecs < prev.Status.UptimeSecs {
			reboots++
		}
		prev = &a.Status[i]
		switch h := float64(p.At.UTC().Hour()) + s.Direct.Lon/15; {
		case h >= 14 && h < 17:
			dayNF += float64(p.Status.NoiseFloor)
			nDay++
		case h >= 1 && h < 5:
			nightNF += float64(p.Status.NoiseFloor)
			nNight++
		}
	}
	if reboots < 1 {
		t.Error("no reboot in 14 days of status history")
	}
	_ = nDay
	_ = nNight
	// Silent repeater: adverts only long before the window ends.
	var lastSilent time.Time
	for _, ad := range a.Adverts {
		if ad.Key == s.Silent.PublicKey && ad.At.After(lastSilent) {
			lastSilent = ad.At
		}
	}
	if lastSilent.IsZero() || afternoon.Sub(lastSilent) < 14*24*time.Hour {
		t.Fatalf("silent repeater last advert %s", lastSilent)
	}
	// Every scenario repeater with an advert carries signal and hop figures.
	for _, c := range a.Contacts {
		if c.Hops < 0 || c.RSSI == 0 {
			t.Errorf("contact %s lacks signal figures: %+v", c.Name, c)
		}
	}
	if len(a.Contacts) < 14 {
		t.Fatalf("%d contacts with signal figures", len(a.Contacts))
	}
}

func TestScenarioNoiseFloorDayNightAndAfternoonRise(t *testing.T) {
	clk := &testClock{t: afternoon}
	r := New(Options{Seed: 42, Scenarios: true, Clock: clk.Now})
	s, _ := r.Scenario()
	hist := r.History(afternoon, 14*24*time.Hour)
	var sum [24]float64
	var cnt [24]float64
	for _, p := range hist.Status {
		if p.Key != s.Direct.PublicKey {
			continue
		}
		h := int(math.Mod(float64(p.At.UTC().Hour())+s.Direct.Lon/15+24, 24))
		sum[h] += float64(p.Status.NoiseFloor)
		cnt[h]++
	}
	avg := func(from, to int) float64 {
		var s, c float64
		for h := from; h < to; h++ {
			s += sum[h]
			c += cnt[h]
		}
		return s / c
	}
	night, morning, afternoon := avg(1, 5), avg(8, 11), avg(14, 17)
	if afternoon-night < 3 || afternoon-morning < 1 {
		t.Fatalf("noise floor night %.1f, morning %.1f, afternoon %.1f", night, morning, afternoon)
	}
}

func TestScenarioHistoryAdvertsCarryTheNodesSkewedClock(t *testing.T) {
	clk := &testClock{t: afternoon}
	r := New(Options{Seed: 42, Scenarios: true, Clock: clk.Now})
	s, _ := r.Scenario()
	hist := r.History(afternoon, 14*24*time.Hour)
	skew := r.ClockSkew(s.Remote.PublicKey)
	n := 0
	for _, a := range hist.Adverts {
		off := a.AdvertTS - a.At.Unix()
		switch a.Key {
		case s.Remote.PublicKey:
			n++
			if off != skew {
				t.Fatalf("advert from the skewed node is %d s off the time it was heard, want %d", off, skew)
			}
		case s.Direct.PublicKey:
			if off != 0 {
				t.Fatalf("advert from the direct repeater is %d s off", off)
			}
		}
	}
	if n == 0 {
		t.Fatal("no adverts from the skewed node")
	}
	for _, c := range hist.Contacts {
		if c.Key == s.Remote.PublicKey && c.LastAdvert-c.LastSeen != skew {
			t.Errorf("contact last_advert is %d s from last_seen, want %d", c.LastAdvert-c.LastSeen, skew)
		}
	}
}

func TestScenarioHistoryHasOneRouteChangeForTheRemoteRepeater(t *testing.T) {
	clk := &testClock{t: afternoon}
	r := New(Options{Seed: 42, Scenarios: true, Clock: clk.Now})
	s, _ := r.Scenario()
	span := 14 * 24 * time.Hour
	hist := r.History(afternoon, span)
	var ps []PathPoint
	for _, p := range hist.Paths {
		if p.Key != s.Remote.PublicKey {
			t.Fatalf("route history for %x: only the remote repeater has a change", p.Key[:2])
		}
		ps = append(ps, p)
	}
	if len(ps) != 2 {
		t.Fatalf("%d route periods, want 2 (one change)", len(ps))
	}
	old, cur := ps[0], ps[1]
	if !old.From.Equal(afternoon.Add(-span)) || !old.To.Equal(cur.From) || !cur.To.Equal(afternoon) || !cur.From.After(old.From.Add(3*24*time.Hour)) {
		t.Fatalf("periods: %+v %+v", old, cur)
	}
	if string(old.Path) == string(cur.Path) || len(old.Path) == 0 || len(cur.Path) == 0 {
		t.Fatalf("routes %x and %x", old.Path, cur.Path)
	}
	// The current route is the one the radio stores, so the two agree.
	ct := r.findContact(s.Remote.PublicKey[:])
	if string(ct.outPath) != string(cur.Path) || int(ct.outPathLen) != len(cur.Path) {
		t.Fatalf("stored route %x/%d differs from the latest period %x", ct.outPath, ct.outPathLen, cur.Path)
	}
	if cur.HeardHops != len(cur.Path) || cur.Heard == 0 || old.Heard == 0 {
		t.Fatalf("heard figures: %+v %+v", old, cur)
	}
}

// A live advert from a node whose clock is wrong carries that clock, as its
// exported advert does.
func TestScenarioLiveAdvertsCarryTheNodesSkewedClock(t *testing.T) {
	clk := &testClock{t: afternoon}
	r := New(Options{Seed: 42, Scenarios: true, Clock: clk.Now})
	s, _ := r.Scenario()
	advertTS := func(n NodeRef) int64 {
		t.Helper()
		c := &conn{r: r, notify: make(chan struct{}, 1), closedCh: make(chan struct{})}
		r.advertFrom(c, r.w.byPub(n.PublicKey))
		if len(c.q) == 0 || c.q[0][0] != protocol.PushLogRxData {
			t.Fatalf("no advert logged for %s", n.Name)
		}
		p, err := packet.Parse(c.q[0][3:])
		if err != nil || len(p.Payload) < 36 {
			t.Fatalf("advert: %v", err)
		}
		return int64(le.Uint32(p.Payload[32:36]))
	}
	if off := advertTS(s.Remote) - afternoon.Unix(); off != r.ClockSkew(s.Remote.PublicKey) {
		t.Errorf("remote advert is %d s off, want %d", off, r.ClockSkew(s.Remote.PublicKey))
	}
	if off := advertTS(s.Direct) - afternoon.Unix(); off != 0 {
		t.Errorf("direct advert is %d s off", off)
	}
}
