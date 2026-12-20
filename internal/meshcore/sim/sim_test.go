// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package sim

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"encoding/hex"
	"errors"
	"io"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/vavallee/hoplight/internal/meshcore/client"
	"github.com/vavallee/hoplight/internal/meshcore/packet"
	"github.com/vavallee/hoplight/internal/meshcore/protocol"
)

func testOpts() Options {
	return Options{Seed: 42, HopDelay: time.Millisecond}
}

type harness struct {
	r      *Radio
	cli    *client.Client
	pushes chan []byte
	ctx    context.Context
}

func newHarness(t *testing.T, o Options) *harness {
	t.Helper()
	r := New(o)
	conn, err := r.Dial(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	h := &harness{r: r, pushes: make(chan []byte, 4096), ctx: context.Background()}
	h.cli = client.New(conn, slog.New(slog.NewTextHandler(io.Discard, nil)), func(f []byte) {
		select {
		case h.pushes <- f:
		default:
		}
	})
	t.Cleanup(func() { _ = h.cli.Close() })
	return h
}

func (h *harness) do(t *testing.T, f []byte) []byte {
	t.Helper()
	reply, err := h.cli.Do(h.ctx, f)
	if err != nil {
		t.Fatalf("command 0x%02x: %v", f[0], err)
	}
	return reply
}

func wantDeviceErr(t *testing.T, err error, code byte) {
	t.Helper()
	var de *protocol.DeviceError
	if !errors.As(err, &de) || de.Code != code {
		t.Fatalf("want device error %d, got %v", code, err)
	}
}

func (h *harness) pick(t *testing.T, fn func(NodeInfo) bool) NodeInfo {
	t.Helper()
	for _, n := range h.r.Nodes() {
		if fn(n) {
			return n
		}
	}
	t.Fatal("no node matches")
	return NodeInfo{}
}

func TestIdentityMatchesEd25519(t *testing.T) {
	for i := range 8 {
		seed := bytes.Repeat([]byte{byte(i*31 + 7)}, 32)
		seed[0] = byte(i)
		id := identityFromSeed(seed)
		std := ed25519.NewKeyFromSeed(seed)
		if !bytes.Equal(id.pub[:], std.Public().(ed25519.PublicKey)) {
			t.Fatalf("pubkey mismatch for seed %d", i)
		}
		pub, err := id.prv.PublicKey()
		if err != nil || pub != id.pub {
			t.Fatalf("PrivateKey.PublicKey disagrees: %v", err)
		}
		msg := []byte("hoplight advert signing check")
		if got, want := id.sign(msg), ed25519.Sign(std, msg); !bytes.Equal(got, want) {
			t.Fatalf("signature differs from crypto/ed25519")
		}
	}
}

func TestDeterministicWorld(t *testing.T) {
	a, b := New(Options{Seed: 7}).Nodes(), New(Options{Seed: 7}).Nodes()
	if len(a) != 25 || len(a) != len(b) {
		t.Fatalf("node counts %d %d", len(a), len(b))
	}
	types := map[byte]int{}
	for i := range a {
		if a[i].PublicKey != b[i].PublicKey || a[i].Name != b[i].Name || !bytes.Equal(a[i].Path, b[i].Path) || a[i].Stored != b[i].Stored {
			t.Fatalf("node %d differs between runs", i)
		}
		if !a[i].Reachable {
			t.Fatalf("node %s unreachable", a[i].Name)
		}
		types[a[i].Type]++
	}
	if types[protocol.AdvTypeRepeater] != 10 || types[protocol.AdvTypeChat] == 0 || types[protocol.AdvTypeRoom] == 0 || types[protocol.AdvTypeSensor] == 0 {
		t.Fatalf("type mix %v", types)
	}
	if c := New(Options{Seed: 8}).Nodes(); c[0].PublicKey == a[0].PublicKey {
		t.Fatal("different seeds produced the same network")
	}
}

func TestHandshakeAndConfig(t *testing.T) {
	h := newHarness(t, testOpts())
	dev, err := protocol.ParseDeviceInfo(h.do(t, protocol.DeviceQuery(3)))
	if err != nil || dev.FirmwareVerCode != fwVerCode || dev.MaxChannels != 8 || dev.MaxContacts != maxContacts || dev.Model != deviceModel {
		t.Fatalf("device info %+v %v", dev, err)
	}
	self, err := protocol.ParseSelfInfo(h.do(t, protocol.AppStart("test")))
	if err != nil || self.Name != "HopLight Sim" || self.PublicKey != h.r.SelfPublicKey() || self.FreqKHz != 910525 || self.Lat != 45.5 {
		t.Fatalf("self info %+v %v", self, err)
	}
	now := uint32(time.Now().Unix()) //nolint:gosec
	h.do(t, protocol.SetDeviceTime(now))
	_, err = h.cli.Do(h.ctx, protocol.SetDeviceTime(now-120))
	wantDeviceErr(t, err, protocol.ErrIllegalArg)
	ct := h.do(t, protocol.Simple(protocol.CmdGetDeviceTime))
	if ct[0] != protocol.RespCurrTime || le.Uint32(ct[1:]) < now {
		t.Fatalf("device time %x", ct)
	}
	bs, err := protocol.ParseBattStorage(h.do(t, protocol.Simple(protocol.CmdGetBattAndStorage)))
	if err != nil || bs.BatteryMV < 3500 || bs.StorageTotalKB == 0 {
		t.Fatalf("batt %+v %v", bs, err)
	}

	// Config writes are reflected by the next APP_START.
	h.do(t, protocol.SetAdvertName("Renamed"))
	h.do(t, protocol.SetAdvertLatLon(45.1, -73.2))
	h.do(t, protocol.SetTxPower(10))
	h.do(t, protocol.SetRadioParams(869525, 250000, 11, 5, false))
	h.do(t, protocol.SetOtherParams(protocol.OtherParams{ManualAddContacts: true, TelemetryBase: 2, AdvertLocShare: true, MultiAcks: 1}))
	_, err = h.cli.Do(h.ctx, protocol.SetTxPower(40))
	wantDeviceErr(t, err, protocol.ErrIllegalArg)
	_, err = h.cli.Do(h.ctx, protocol.SetRadioParams(100, 250000, 11, 5, false))
	wantDeviceErr(t, err, protocol.ErrIllegalArg)
	self, _ = protocol.ParseSelfInfo(h.do(t, protocol.AppStart("test")))
	if self.Name != "Renamed" || self.Lat != 45.1 || self.Lon != -73.2 || self.TxPower != 10 || self.FreqKHz != 869525 || self.BandwidthHz != 250000 ||
		self.SF != 11 || !self.ManualAdd || self.TelemetryBase != 2 || !self.AdvertLocShare || self.MultiAcks != 1 {
		t.Fatalf("config not applied: %+v", self)
	}
	h.do(t, protocol.SetPathHashMode(1))
	dev, _ = protocol.ParseDeviceInfo(h.do(t, protocol.DeviceQuery(3)))
	if dev.PathHashMode != 1 {
		t.Fatalf("path hash mode %d", dev.PathHashMode)
	}

	h.do(t, protocol.SetTuningParams(0.5, 1.5))
	tp, err := protocol.ParseTuningParams(h.do(t, protocol.Simple(protocol.CmdGetTuningParams)))
	if err != nil || tp.RxDelayBase != 0.5 || tp.AirtimeFactor != 1.5 {
		t.Fatalf("tuning %+v %v", tp, err)
	}
	h.do(t, protocol.SetCustomVar("gps", "1"))
	if v := protocol.ParseCustomVars(h.do(t, protocol.Simple(protocol.CmdGetCustomVars))); v["gps"] != "1" || v["gps_interval"] != "900" {
		t.Fatalf("custom vars %v", v)
	}
	h.do(t, protocol.SetAutoaddConfig(1, 3))
	if f := h.do(t, protocol.Simple(protocol.CmdGetAutoaddConfig)); f[0] != protocol.RespAutoaddConfig || f[1] != 1 || f[2] != 3 {
		t.Fatalf("autoadd %x", f)
	}
	if f := h.do(t, protocol.Simple(protocol.CmdGetDefaultFloodScope)); len(f) != 1 || f[0] != protocol.RespDefaultFloodScope {
		t.Fatalf("flood scope %x", f)
	}

	for k, want := range map[byte]string{protocol.StatsCore: "core", protocol.StatsRadio: "radio", protocol.StatsPackets: "packets"} {
		v, err := protocol.ParseStats(h.do(t, protocol.GetStats(k)))
		if err != nil {
			t.Fatalf("stats %s: %v", want, err)
		}
		switch st := v.(type) {
		case *protocol.CoreStats:
			if st.UptimeSecs == 0 || st.BatteryMV == 0 {
				t.Fatalf("core %+v", st)
			}
		case *protocol.RadioStats:
			if st.NoiseFloor > -100 || st.NoiseFloor < -125 {
				t.Fatalf("radio %+v", st)
			}
		case *protocol.PacketStats:
			if st.Recv == 0 || st.Sent == 0 || st.RecvFlood+st.RecvDirect != st.Recv {
				t.Fatalf("packets %+v", st)
			}
		}
	}
	_, err = h.cli.Do(h.ctx, protocol.GetStats(9))
	wantDeviceErr(t, err, protocol.ErrIllegalArg)
	_, err = h.cli.Do(h.ctx, []byte{0x7E})
	wantDeviceErr(t, err, protocol.ErrUnsupportedCmd)

	// Signing with the companion key.
	h.do(t, protocol.Simple(protocol.CmdSignStart))
	h.do(t, append([]byte{protocol.CmdSignData}, "sign me"...))
	sig := h.do(t, protocol.Simple(protocol.CmdSignFinish))
	pub := h.r.SelfPublicKey()
	if sig[0] != protocol.RespSignature || !ed25519.Verify(pub[:], []byte("sign me"), sig[1:65]) {
		t.Fatal("signature does not verify")
	}
	// The exported private key is the firmware's expanded form.
	pk := h.do(t, protocol.Simple(protocol.CmdExportPrivateKey))
	var prv packet.PrivateKey
	copy(prv[:], pk[1:])
	if p, _ := prv.PublicKey(); pk[0] != protocol.RespPrivateKey || p != pub {
		t.Fatal("exported key does not match self")
	}
	// Self export is a valid signed advert.
	ex := h.do(t, protocol.ExportContact(nil))
	p, err := packet.Parse(ex[1:])
	if err != nil || !packet.VerifyAdvert(p.Payload) {
		t.Fatalf("self export: %v", err)
	}
	if out := h.do(t, protocol.RunCLICommand("ver")); out[0] != protocol.RespCLIReply || !strings.HasPrefix(string(out[1:]), "v1.19") {
		t.Fatalf("companion cli %q", out)
	}
}

func TestContactsAndChannels(t *testing.T) {
	h := newHarness(t, testOpts())
	h.do(t, protocol.DeviceQuery(3))
	cs, wm, err := h.cli.GetContacts(h.ctx, 0)
	if err != nil {
		t.Fatal(err)
	}
	stored := map[[32]byte]NodeInfo{}
	for _, n := range h.r.Nodes() {
		if n.Stored {
			stored[n.PublicKey] = n
		}
	}
	if len(cs) != len(stored) || len(cs) < 10 || wm == 0 {
		t.Fatalf("got %d contacts (stored %d), watermark %d", len(cs), len(stored), wm)
	}
	var maxMod uint32
	for _, c := range cs {
		n, ok := stored[c.PublicKey]
		if !ok || c.Name != n.Name || c.Type != n.Type {
			t.Fatalf("contact %x mismatch", c.PublicKey[:6])
		}
		if c.OutPathLen != protocol.OutPathUnknown && !bytes.Equal(c.OutPath, n.Path) {
			t.Fatalf("contact %s path %x want %x", c.Name, c.OutPath, n.Path)
		}
		maxMod = max(maxMod, c.LastMod)
	}
	if wm != maxMod {
		t.Fatalf("watermark %d, max lastmod %d", wm, maxMod)
	}
	if again, _, err := h.cli.GetContacts(h.ctx, wm); err != nil || len(again) != 0 {
		t.Fatalf("since-watermark dump returned %d (%v)", len(again), err)
	}
	// Contact by key, reset path, remove.
	key := cs[0].PublicKey
	c, err := protocol.ParseContact(h.do(t, protocol.WithKey(protocol.CmdGetContactByKey, key)))
	if err != nil || c.PublicKey != key {
		t.Fatalf("by key %v", err)
	}
	h.do(t, protocol.WithKey(protocol.CmdResetPath, key))
	c, _ = protocol.ParseContact(h.do(t, protocol.WithKey(protocol.CmdGetContactByKey, key)))
	if c.OutPathLen != protocol.OutPathUnknown {
		t.Fatal("reset path ignored")
	}
	h.do(t, protocol.WithKey(protocol.CmdRemoveContact, key))
	_, err = h.cli.Do(h.ctx, protocol.WithKey(protocol.CmdGetContactByKey, key))
	wantDeviceErr(t, err, protocol.ErrNotFound)
	h.do(t, protocol.EncodeContact(c))
	if _, err := h.cli.Do(h.ctx, protocol.WithKey(protocol.CmdGetContactByKey, key)); err != nil {
		t.Fatalf("re-added contact: %v", err)
	}

	for i := range 9 {
		f, err := h.cli.Do(h.ctx, protocol.GetChannel(byte(i)))
		if i == 8 {
			wantDeviceErr(t, err, protocol.ErrNotFound)
			break
		}
		ci, perr := protocol.ParseChannelInfo(f)
		if err != nil || perr != nil {
			t.Fatalf("channel %d: %v %v", i, err, perr)
		}
		switch i {
		case 0:
			if ci.Name != "Public" || ci.Secret != protocol.PublicChannelSecret {
				t.Fatalf("slot 0 %+v", ci)
			}
		case 1:
			if ci.Name != "#test" || ci.Secret != packet.HashtagChannelKey("#test") {
				t.Fatalf("slot 1 %+v", ci)
			}
		default:
			if !ci.Empty() {
				t.Fatalf("slot %d not empty", i)
			}
		}
	}
	sec := packet.HashtagChannelKey("#hoplight")
	h.do(t, protocol.SetChannel(3, "#hoplight", sec))
	ci, _ := protocol.ParseChannelInfo(h.do(t, protocol.GetChannel(3)))
	if ci.Name != "#hoplight" || ci.Secret != sec {
		t.Fatalf("slot 3 after set %+v", ci)
	}
	if f := h.do(t, protocol.SendChannelTxtMsg(3, uint32(time.Now().Unix()), "hello")); f[0] != protocol.RespOK { //nolint:gosec
		t.Fatalf("channel send %x", f)
	}
	_, err = h.cli.Do(h.ctx, protocol.SendChannelTxtMsg(5, 1, "x"))
	wantDeviceErr(t, err, protocol.ErrNotFound)
	h.do(t, protocol.SetChannel(3, "", [16]byte{}))
	ci, _ = protocol.ParseChannelInfo(h.do(t, protocol.GetChannel(3)))
	if !ci.Empty() {
		t.Fatal("slot 3 not cleared")
	}
	if f := h.do(t, protocol.Simple(protocol.CmdSyncNextMessage)); f[0] != protocol.RespNoMoreMessages {
		t.Fatalf("queue not empty: %x", f)
	}
}

func isRepeater(n NodeInfo) bool { return n.Stored && n.Type == protocol.AdvTypeRepeater }

func TestRemoteRequests(t *testing.T) {
	h := newHarness(t, testOpts())
	h.do(t, protocol.DeviceQuery(3))
	rep := h.pick(t, func(n NodeInfo) bool { return isRepeater(n) && n.Neighbours > 0 })
	pub := rep.PublicKey

	// Wrong password: SENT, then silence.
	sent, err := protocol.ParseSent(h.do(t, protocol.SendLogin(pub, "nope")))
	if err != nil || sent.Tag != le.Uint32(pub[:4]) {
		t.Fatalf("login sent %+v %v", sent, err)
	}
	if _, err := h.cli.WaitPush(h.ctx, func(f []byte) bool { return f[0] == protocol.PushLoginSuccess || f[0] == protocol.PushLoginFail }, 150*time.Millisecond); !errors.Is(err, client.ErrTimeout) {
		t.Fatalf("wrong password answered: %v", err)
	}
	// ACL before admin login: no answer.
	_, _ = protocol.ParseSent(h.do(t, append(protocol.WithKey(protocol.CmdSendBinaryReq, pub), protocol.AccessListReq()...)))
	if _, err := h.cli.WaitPush(h.ctx, func(f []byte) bool { return f[0] == protocol.PushBinaryResponse }, 150*time.Millisecond); !errors.Is(err, client.ErrTimeout) {
		t.Fatalf("ACL without login answered: %v", err)
	}

	f, _, err := h.cli.MeshRequest(h.ctx, protocol.SendLogin(pub, "password"), func(_ *protocol.Sent, p []byte) bool {
		return p[0] == protocol.PushLoginSuccess && bytes.Equal(p[2:8], pub[:6])
	}, 1)
	if err != nil {
		t.Fatal(err)
	}
	lr, err := protocol.ParseLogin(f)
	if err != nil || !lr.OK || !lr.IsAdmin || !lr.HasACL || lr.FwLevel != 2 || lr.ServerTS == 0 {
		t.Fatalf("login %+v %v", lr, err)
	}
	if _, err := h.cli.Do(h.ctx, protocol.WithKey(protocol.CmdHasConnection, pub)); err != nil {
		t.Fatalf("has connection: %v", err)
	}

	binary := func(data []byte) []byte {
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
			t.Fatalf("binary 0x%02x: %v", data[0], err)
		}
		br, _ := protocol.ParseBinaryResponse(f)
		return br.Body
	}
	st, err := protocol.ParseRepeaterStatus(binary([]byte{protocol.ReqGetStatus}), false)
	if err != nil || st.UptimeSecs == 0 || st.PacketsRecv == 0 || st.RxAirSecs == nil || st.RecvErrors == nil || st.NoiseFloor > -100 {
		t.Fatalf("status %+v %v", st, err)
	}
	lpp := protocol.ParseLPP(binary(protocol.TelemetryReqBody()))
	if len(lpp) < 2 || lpp[0].Name != "voltage" || lpp[1].Name != "temperature" {
		t.Fatalf("telemetry %+v", lpp)
	}
	np, err := protocol.ParseNeighbours(binary(protocol.NeighboursReq(50, 0, 2, 6, 1)), 6)
	if err != nil || np.Total != rep.Neighbours || len(np.Entries) != rep.Neighbours {
		t.Fatalf("neighbours %+v want %d (%v)", np, rep.Neighbours, err)
	}
	for i := 1; i < len(np.Entries); i++ {
		if np.Entries[i].SNR > np.Entries[i-1].SNR {
			t.Fatal("neighbours not ordered by SNR")
		}
	}
	if pg, _ := protocol.ParseNeighbours(binary(protocol.NeighboursReq(1, 0, 0, 4, 2)), 4); pg.Total != rep.Neighbours || len(pg.Entries) != 1 || len(pg.Entries[0].Prefix) != 8 {
		t.Fatalf("neighbour page %+v", pg)
	}
	acl := protocol.ParseACL(binary(protocol.AccessListReq()))
	self := h.r.SelfPublicKey()
	if len(acl) < 2 || acl[0].Prefix != hex.EncodeToString(self[:6]) || acl[0].Role != "admin" {
		t.Fatalf("acl %+v", acl)
	}
	oi := protocol.ParseOwnerInfo(binary([]byte{protocol.ReqGetOwnerInfo}))
	if oi.Name != rep.Name || !strings.HasPrefix(oi.FirmwareVersion, "v1.") || oi.Owner == "" {
		t.Fatalf("owner %+v", oi)
	}

	// Remote CLI: reply queued as a CLI-typed message carrying our prefix.
	frame, _ := protocol.SendTxtMsg(protocol.TxtCLIData, 0, 0, pub[:6], "ab|get name")
	if s, _ := protocol.ParseSent(h.do(t, frame)); s.Tag != 0 {
		t.Fatalf("CLI SENT tag %d", s.Tag)
	}
	if _, err := h.cli.WaitPush(h.ctx, func(f []byte) bool { return f[0] == protocol.PushMsgWaiting }, 2*time.Second); err != nil {
		t.Fatal(err)
	}
	m, err := protocol.ParseContactMsg(h.do(t, protocol.Simple(protocol.CmdSyncNextMessage)))
	if err != nil || m.TxtType != protocol.TxtCLIData || m.Text != "ab|> "+rep.Name || !bytes.Equal(m.SenderPrefix, pub[:6]) || m.SNR == nil {
		t.Fatalf("cli reply %+v %v", m, err)
	}

	// Unknown destination.
	var unknown [32]byte
	unknown[0] = 0xEE
	_, err = h.cli.Do(h.ctx, protocol.SendLogin(unknown, "password"))
	wantDeviceErr(t, err, protocol.ErrNotFound)
	_, err = h.cli.Do(h.ctx, append(protocol.WithKey(protocol.CmdSendBinaryReq, unknown), 1))
	wantDeviceErr(t, err, protocol.ErrNotFound)
}

func TestDirectMessage(t *testing.T) {
	h := newHarness(t, testOpts())
	h.do(t, protocol.DeviceQuery(3))
	chat := h.pick(t, func(n NodeInfo) bool { return n.Stored && n.Type == protocol.AdvTypeChat && n.Hops > 0 })
	ts := uint32(time.Now().Unix()) //nolint:gosec
	wait, cancel := h.cli.Waiter(func(f []byte) bool { return f[0] == protocol.PushSendConfirmed })
	defer cancel()
	frame, _ := protocol.SendTxtMsg(protocol.TxtPlain, 0, ts, chat.PublicKey[:6], "hello mesh")
	sent, err := protocol.ParseSent(h.do(t, frame))
	if err != nil {
		t.Fatal(err)
	}
	if want := packet.AckCRC(ts, 0, []byte("hello mesh"), h.r.SelfPublicKey()); sent.Tag != want {
		t.Fatalf("ack tag %08x want %08x", sent.Tag, want)
	}
	f, err := wait(h.ctx, 2*time.Second)
	if err != nil {
		t.Fatal(err)
	}
	sc, err := protocol.ParseSendConfirmed(f)
	if err != nil || sc.AckCRC != sent.Tag {
		t.Fatalf("confirm %+v %v", sc, err)
	}
	var zero [6]byte
	frame, _ = protocol.SendTxtMsg(protocol.TxtPlain, 0, ts, zero[:], "x")
	_, err = h.cli.Do(h.ctx, frame)
	wantDeviceErr(t, err, protocol.ErrNotFound)
}

func TestTraceDiscoveryAndNodeDiscover(t *testing.T) {
	h := newHarness(t, testOpts())
	h.do(t, protocol.DeviceQuery(3))
	direct := h.pick(t, func(n NodeInfo) bool { return n.Direct && n.Type == protocol.AdvTypeRepeater })
	td, _, err := h.cli.Trace(h.ctx, 0xC0FFEE, 0, 1, direct.PublicKey[:1])
	if err != nil {
		t.Fatal(err)
	}
	if td.Tag != 0xC0FFEE || len(td.Hops) != 1 || td.Hops[0] != hex.EncodeToString(direct.PublicKey[:1]) || len(td.SNRs) != 2 {
		t.Fatalf("trace %+v", td)
	}
	// Out and back through two repeaters, with 2-byte hashes.
	var far NodeInfo
	for _, n := range h.r.Nodes() {
		if n.Type == protocol.AdvTypeRepeater && n.Hops == 1 {
			far = n
			break
		}
	}
	if far.Hops == 1 {
		hops := append(append([]byte{}, h.pathPrefix(far.Path[0], 2)...), far.PublicKey[:2]...)
		hops = append(hops, h.pathPrefix(far.Path[0], 2)...)
		td, _, err := h.cli.Trace(h.ctx, 77, 0, 2, hops)
		if err != nil || len(td.Hops) != 3 || len(td.SNRs) != 4 || td.HashSize != 2 {
			t.Fatalf("multi-hop trace %+v %v", td, err)
		}
	}
	// A path through a non-neighbour dies silently.
	bad, _ := protocol.SendTracePath(5, 0, 1, []byte{h.notNeighbourHash(t)})
	h.do(t, bad)
	if _, err := h.cli.WaitPush(h.ctx, func(f []byte) bool { return f[0] == protocol.PushTraceData }, 150*time.Millisecond); !errors.Is(err, client.ErrTimeout) {
		t.Fatalf("bad trace answered: %v", err)
	}

	tgt := h.pick(t, func(n NodeInfo) bool { return n.Stored && n.Hops >= 2 })
	f, _, err := h.cli.MeshRequest(h.ctx, protocol.SendPathDiscovery(tgt.PublicKey), func(_ *protocol.Sent, p []byte) bool {
		return p[0] == protocol.PushPathDiscoveryResponse && bytes.Equal(p[2:8], tgt.PublicKey[:6])
	}, 2)
	if err != nil {
		t.Fatal(err)
	}
	pd, err := protocol.ParsePathDiscovery(f)
	if err != nil || !bytes.Equal(pd.OutPath, tgt.Path) || len(pd.InPath) != len(tgt.Path) || pd.InPath[0] != tgt.Path[len(tgt.Path)-1] {
		t.Fatalf("path discovery %+v want %x (%v)", pd, tgt.Path, err)
	}

	var wantResp int
	for _, n := range h.r.Nodes() {
		if n.Direct && n.Type == protocol.AdvTypeRepeater {
			wantResp++
		}
	}
	h.do(t, protocol.SendControlData(protocol.NodeDiscoverReq(0xABCD, 1<<protocol.AdvTypeRepeater, true, 0)))
	got := map[string]bool{}
	deadline := time.After(2 * time.Second)
	for len(got) < wantResp {
		select {
		case p := <-h.pushes:
			if p[0] != protocol.PushControlData {
				continue
			}
			cd, err := protocol.ParseControlData(p)
			if err != nil {
				t.Fatal(err)
			}
			dr, err := protocol.ParseDiscoverResp(cd.Payload)
			if err != nil || dr.Tag != 0xABCD || dr.NodeType != protocol.AdvTypeRepeater || len(dr.Key) != 16 {
				t.Fatalf("discover resp %+v %v", dr, err)
			}
			got[dr.Key] = true
		case <-deadline:
			t.Fatalf("got %d of %d discover responses", len(got), wantResp)
		}
	}
}

func (h *harness) pathPrefix(hash byte, size int) []byte {
	for _, n := range h.r.Nodes() {
		if n.Type == protocol.AdvTypeRepeater && n.PublicKey[0] == hash {
			return n.PublicKey[:size]
		}
	}
	return nil
}

func (h *harness) notNeighbourHash(t *testing.T) byte {
	used := map[byte]bool{}
	for _, n := range h.r.Nodes() {
		if n.Direct {
			used[n.PublicKey[0]] = true
		}
	}
	for b := 0; b < 256; b++ {
		if !used[byte(b)] {
			return byte(b)
		}
	}
	t.Fatal("no free hash")
	return 0
}

func TestBackgroundTraffic(t *testing.T) {
	o := testOpts()
	o.Traffic, o.TrafficInterval = true, 2*time.Millisecond
	h := newHarness(t, o)
	h.do(t, protocol.DeviceQuery(3))
	keys := map[byte][16]byte{
		packet.ChannelHash(protocol.PublicChannelSecret[:]): protocol.PublicChannelSecret,
	}
	tk := packet.HashtagChannelKey("#test")
	keys[packet.ChannelHash(tk[:])] = tk

	var adverts, groups, dms, waiting, others int
	deadline := time.After(5 * time.Second)
	for adverts < 3 || groups < 3 || waiting < 1 || others < 3 || dms < 1 {
		select {
		case <-deadline:
			t.Fatalf("adverts=%d groups=%d dms=%d waiting=%d others=%d", adverts, groups, dms, waiting, others)
		case f := <-h.pushes:
			switch f[0] {
			case protocol.PushMsgWaiting:
				waiting++
			case protocol.PushLogRxData:
				lr, err := protocol.ParseLogRx(f)
				if err != nil {
					t.Fatal(err)
				}
				p, err := packet.Parse(lr.Raw)
				if err != nil {
					t.Fatalf("unparseable packet %x: %v", lr.Raw, err)
				}
				switch p.Type {
				case packet.TypeAdvert:
					a, err := packet.DecodeAdvert(p.Payload)
					if err != nil || !a.SigValid || a.Name == "" {
						t.Fatalf("bad advert %+v %v", a, err)
					}
					adverts++
				case packet.TypeGrpTxt:
					g, err := packet.SplitGroup(p.Payload)
					if err != nil {
						t.Fatal(err)
					}
					key, ok := keys[g.ChannelHash]
					if !ok {
						others++
						continue
					}
					pt, err := packet.MACThenDecrypt(key[:], g.MAC, g.CT)
					if err != nil {
						t.Fatalf("group decrypt: %v", err)
					}
					gt, err := packet.ParseGroupText(pt)
					if err != nil || gt.Sender == "" || gt.Text == "" || gt.Timestamp == 0 {
						t.Fatalf("group text %+v %v", gt, err)
					}
					groups++
				case packet.TypeTxtMsg:
					d, err := packet.SplitDatagram(p.Payload)
					if err != nil {
						t.Fatal(err)
					}
					self := h.r.SelfPublicKey()
					if d.Dest != self[0] {
						others++
						continue
					}
					// Decrypt with the companion's real key.
					sender := h.findByHash(d.Src)
					if sender == nil {
						continue
					}
					secret, _ := packet.SharedSecret(h.r.self.prv, sender.PublicKey)
					pt, err := packet.MACThenDecrypt(secret[:], d.MAC, d.CT)
					if err != nil {
						continue // ambiguous 1-byte source hash
					}
					if m, err := packet.ParseTxtMsg(pt); err == nil && m.Text != "" {
						dms++
					}
				default:
					others++
				}
			}
		}
	}
	// Queued messages drain as parseable frames.
	for range 100 {
		f := h.do(t, protocol.Simple(protocol.CmdSyncNextMessage))
		if f[0] == protocol.RespNoMoreMessages {
			break
		}
		switch f[0] {
		case protocol.RespContactMsgRecvV3:
			if _, err := protocol.ParseContactMsg(f); err != nil {
				t.Fatal(err)
			}
		case protocol.RespChannelMsgRecvV3:
			m, err := protocol.ParseChannelMsg(f)
			if err != nil || m.Sender == "" || m.Channel > 1 {
				t.Fatalf("channel msg %+v %v", m, err)
			}
		default:
			t.Fatalf("unexpected queued frame %x", f)
		}
	}
}

func (h *harness) findByHash(b byte) *NodeInfo {
	for _, n := range h.r.Nodes() {
		if n.PublicKey[0] == b && n.Type == protocol.AdvTypeChat {
			return &n
		}
	}
	return nil
}

func TestConnLifecycle(t *testing.T) {
	r := New(testOpts())
	c1, _ := r.Dial(context.Background())
	if err := c1.WriteFrame(protocol.DeviceQuery(3)); err != nil {
		t.Fatal(err)
	}
	if f, err := c1.ReadFrame(); err != nil || f[0] != protocol.RespDeviceInfo {
		t.Fatalf("read %x %v", f, err)
	}
	// A second client takes over; the first sees EOF.
	c2, _ := r.Dial(context.Background())
	if _, err := c1.ReadFrame(); !errors.Is(err, io.EOF) {
		t.Fatalf("old conn read: %v", err)
	}
	done := make(chan error, 1)
	go func() { _, err := c2.ReadFrame(); done <- err }()
	time.Sleep(10 * time.Millisecond)
	_ = c2.Close()
	select {
	case err := <-done:
		if err == nil {
			t.Fatal("read after close succeeded")
		}
	case <-time.After(time.Second):
		t.Fatal("ReadFrame blocked after Close")
	}
	if err := c2.WriteFrame([]byte{1}); err == nil {
		t.Fatal("write after close succeeded")
	}
	if err := c2.WriteFrame(make([]byte, 200)); err == nil {
		t.Fatal("oversized frame accepted")
	}
	// Reboot drops the link without a reply.
	c3, _ := r.Dial(context.Background())
	_ = c3.WriteFrame(protocol.Reboot())
	if _, err := c3.ReadFrame(); !errors.Is(err, io.EOF) {
		t.Fatalf("after reboot: %v", err)
	}
}

func TestAnonRequests(t *testing.T) {
	h := newHarness(t, testOpts())
	h.do(t, protocol.DeviceQuery(3))
	rep := h.pick(t, func(n NodeInfo) bool { return isRepeater(n) && n.Reachable && n.Hops >= 1 && n.Stored })
	pub := rep.PublicKey

	anon := func(data []byte) (*protocol.Sent, []byte, error) {
		t.Helper()
		f, s, err := h.cli.MeshRequest(h.ctx, protocol.SendAnonReq(pub, data), func(s *protocol.Sent, p []byte) bool {
			br, err := protocol.ParseBinaryResponse(p)
			return err == nil && br.Tag == s.Tag
		}, 0.1)
		if err != nil {
			return s, nil, err
		}
		br, _ := protocol.ParseBinaryResponse(f)
		return s, br.Body, nil
	}
	// silent sends the request and expects only SENT, never a response.
	silent := func(data []byte) *protocol.Sent {
		t.Helper()
		sent, err := protocol.ParseSent(h.do(t, protocol.SendAnonReq(pub, data)))
		if err != nil {
			t.Fatal(err)
		}
		if _, err := h.cli.WaitPush(h.ctx, func(f []byte) bool { return f[0] == protocol.PushBinaryResponse }, 150*time.Millisecond); !errors.Is(err, client.ErrTimeout) {
			t.Fatalf("request 0x%x was answered: %v", data[0], err)
		}
		return sent
	}
	body := func(kind byte) []byte {
		t.Helper()
		ct, err := protocol.ParseContact(h.do(t, protocol.WithKey(protocol.CmdGetContactByKey, pub)))
		if err != nil {
			t.Fatal(err)
		}
		b, err := protocol.AnonReqBody(kind, ct.OutPathLen, ct.OutPath)
		if err != nil {
			t.Fatalf("no out path to build a request from: %v", err)
		}
		return b
	}

	// With no known path the request is flooded, and a repeater only answers a
	// direct one: SENT, then silence.
	if s := silent([]byte{protocol.AnonReqBasic, 0}); !s.Flood {
		t.Fatalf("request without a path was not flooded: %+v", s)
	}

	// A login (flooded) teaches the radio the path.
	if _, _, err := h.cli.MeshRequest(h.ctx, protocol.SendLogin(pub, "password"), func(_ *protocol.Sent, p []byte) bool {
		return p[0] == protocol.PushLoginSuccess
	}, 1); err != nil {
		t.Fatal(err)
	}

	s, resp, err := anon(body(protocol.AnonReqOwner))
	if err != nil || s.Flood {
		t.Fatalf("owner request: %+v %v", s, err)
	}
	o, err := protocol.ParseAnonOwner(resp)
	if err != nil || o.Name != rep.Name || o.Owner == "" || o.ServerTime == 0 {
		t.Fatalf("owner %+v %v", o, err)
	}
	_, resp, err = anon(body(protocol.AnonReqRegions))
	if err != nil {
		t.Fatal(err)
	}
	if r, err := protocol.ParseAnonRegions(resp); err != nil || !r.Wildcard || len(r.Regions) == 0 {
		t.Fatalf("regions %+v %v", r, err)
	}
	_, resp, err = anon(body(protocol.AnonReqBasic))
	if err != nil {
		t.Fatal(err)
	}
	if b, err := protocol.ParseAnonBasic(resp); err != nil || b.ServerTime == 0 || b.Disabled {
		t.Fatalf("basic %+v %v", b, err)
	}

	// A password-looking first byte is a login attempt, not an anonymous request.
	silent(append([]byte{'p'}, body(protocol.AnonReqBasic)[1:]...))
	// A reply path that is not the way back goes nowhere. The repeater counts it
	// as the fourth answer of its three-minute window (4 allowed), so the next
	// valid request is refused as well.
	bad := body(protocol.AnonReqBasic)
	bad[2] ^= 0xFF
	silent(bad)
	silent(body(protocol.AnonReqBasic))
}
