// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package protocol

import (
	"bytes"
	"errors"
	"strings"
	"testing"
)

// raw builds a frame at run time. gosec reads a short slice literal passed to
// a parser as that function's real capacity and reports its bounds-checked
// indexing as out of range (G602); the parsers check len(f) first.
func raw(b ...byte) []byte { return append([]byte(nil), b...) }

func TestPathLengthEncoding(t *testing.T) {
	for _, c := range []struct {
		hops, size int
		enc        byte
	}{{0, 1, 0x00}, {3, 1, 0x03}, {3, 2, 0x43}, {5, 3, 0x85}, {63, 1, 0x3F}, {21, 3, 0x95}} {
		got, err := EncodePathLen(c.hops, c.size)
		if err != nil || got != c.enc {
			t.Errorf("EncodePathLen(%d,%d) = %#x, %v; want %#x", c.hops, c.size, got, err, c.enc)
			continue
		}
		if PathHops(got) != c.hops || PathHashSize(got) != c.size || PathByteLen(got) != c.hops*c.size {
			t.Errorf("%#x decodes to %d hops, size %d, %d bytes", got, PathHops(got), PathHashSize(got), PathByteLen(got))
		}
	}
	for _, bad := range [][2]int{{64, 1}, {-1, 1}, {1, 0}, {1, 4}, {22, 3}} {
		if _, err := EncodePathLen(bad[0], bad[1]); err == nil {
			t.Errorf("EncodePathLen(%d,%d) accepted", bad[0], bad[1])
		}
	}
}

func TestPathLengthUnknownAndInvalid(t *testing.T) {
	if PathByteLen(OutPathUnknown) != -1 || PathHops(OutPathUnknown) != -1 {
		t.Error("0xFF must mean flood / unknown")
	}
	if PathByteLen(0xC1) != -1 {
		t.Error("hash size 4 is not valid")
	}
	if PathByteLen(0x80|63) != -1 {
		t.Error("63 hops of 3 bytes exceeds the 64-byte path")
	}
}

func TestSplitPath(t *testing.T) {
	got := SplitPath([]byte{0xc0, 0xff, 0xee, 0x01, 0xb0}, 2)
	if len(got) != 2 || got[0] != "c0ff" || got[1] != "ee01" {
		t.Errorf("trailing partial hop must be dropped: %v", got)
	}
	if SplitPath([]byte{1}, 0) != nil {
		t.Error("zero hash size")
	}
}

func TestDeviceErrorMessages(t *testing.T) {
	for code, want := range map[byte]string{ErrNotFound: "not found", ErrTableFull: "table full", ErrBadState: "bad state", ErrIllegalArg: "illegal argument", ErrFileIO: "storage", ErrUnsupportedCmd: "unsupported", 99: "error code 99"} {
		if got := (&DeviceError{Code: code}).Error(); !strings.Contains(got, want) {
			t.Errorf("code %d: %q does not mention %q", code, got, want)
		}
	}
	var err error = &DeviceError{Code: ErrNotFound}
	var de *DeviceError
	if !errors.As(err, &de) {
		t.Error("DeviceError not usable with errors.As")
	}
}

func TestCommandEncoders(t *testing.T) {
	var pub [32]byte
	for i := range pub {
		pub[i] = byte(i)
	}
	cases := []struct {
		name string
		got  []byte
		want []byte
	}{
		{"get contacts all", GetContacts(0), []byte{CmdGetContacts}},
		{"get contacts since", GetContacts(0x01020304), []byte{CmdGetContacts, 4, 3, 2, 1}},
		{"set device time", SetDeviceTime(0x11223344), []byte{CmdSetDeviceTime, 0x44, 0x33, 0x22, 0x11}},
		{"advert flood", SendSelfAdvert(true), []byte{CmdSendSelfAdvert, 1}},
		{"advert zero hop", SendSelfAdvert(false), []byte{CmdSendSelfAdvert}},
		{"latlon", SetAdvertLatLon(-1.5, 2.25), []byte{CmdSetAdvertLatLon, 0xA0, 0x1C, 0xE9, 0xFF, 0x10, 0x55, 0x22, 0x00}},
		{"tx power negative", SetTxPower(-3), []byte{CmdSetRadioTxPower, 0xFD}},
		{"radio params", SetRadioParams(910525, 62500, 7, 5, true), append(append([]byte{CmdSetRadioParams}, le4(910525)...), append(le4(62500), 7, 5, 1)...)},
		{"other params", SetOtherParams(OtherParams{ManualAddContacts: true, TelemetryBase: 2, TelemetryLoc: 1, TelemetryEnv: 3, AdvertLocShare: true, MultiAcks: 2}), []byte{CmdSetOtherParams, 1, 2 | 1<<2 | 3<<4, 1, 2}},
		{"other params mask", SetOtherParams(OtherParams{TelemetryBase: 7}), []byte{CmdSetOtherParams, 0, 3, 0, 0}},
		{"tuning", SetTuningParams(1.5, 2), append(append([]byte{CmdSetTuningParams}, le4(1500)...), le4(2000)...)},
		{"get channel", GetChannel(3), []byte{CmdGetChannel, 3}},
		{"login", SendLogin(pub, "pw"), append(append([]byte{CmdSendLogin}, pub[:]...), "pw"...)},
		{"login truncates to 15", SendLogin(pub, "0123456789abcdefXYZ")[33:], []byte("0123456789abcde")},
		{"self telemetry", SelfTelemetryReq(), []byte{CmdSendTelemetryReq, 0, 0, 0}},
		{"stats", GetStats(StatsRadio), []byte{CmdGetStats, StatsRadio}},
		{"reboot", Reboot(), append([]byte{CmdReboot}, "reboot"...)},
		{"export self", ExportContact(nil), []byte{CmdExportContact}},
		{"export other", ExportContact(&pub), append([]byte{CmdExportContact}, pub[:]...)},
		{"path hash mode", SetPathHashMode(2), []byte{CmdSetPathHashMode, 0, 2}},
		{"clear scope", SetFloodScopeKey(nil), []byte{CmdSetFloodScopeKey, 0}},
		{"autoadd", SetAutoaddConfig(5, 3), []byte{CmdSetAutoaddConfig, 5, 3}},
		{"default scope clear", SetDefaultFloodScope("", [16]byte{}), []byte{CmdSetDefaultFloodScope}},
		{"default scope", SetDefaultFloodScope("pine", [16]byte{1, 2, 3}), append(append(append([]byte{CmdSetDefaultFloodScope}, "pine"...), make([]byte, 27)...), 1, 2, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)},
		{"allowed freq", Simple(CmdGetAllowedRepeatFreq), []byte{CmdGetAllowedRepeatFreq}},
		{"cli", RunCLICommand("ver"), append([]byte{CmdRunCLICommand}, "ver"...)},
		{"custom var", SetCustomVar("gps", "1"), append([]byte{CmdSetCustomVar}, "gps:1"...)},
		{"pin", SetDevicePin(123456), append([]byte{CmdSetDevicePin}, le4(123456)...)},
		{"access list", AccessListReq(), []byte{ReqGetAccessList, 0, 0}},
		{"telemetry body", TelemetryReqBody(), []byte{ReqGetTelemetryData, 0, 0, 0, 0}},
		{"neighbours", NeighboursReq(15, 0x0102, 1, 4, 0xAABBCCDD), []byte{ReqGetNeighbours, 0, 15, 2, 1, 1, 4, 0xDD, 0xCC, 0xBB, 0xAA}},
		{"discover", NodeDiscoverReq(0x01020304, 0x04, true, 9), []byte{0x81, 4, 4, 3, 2, 1, 9, 0, 0, 0}},
		{"channel message", SendChannelTxtMsg(2, 7, "hi"), []byte{CmdSendChannelTxtMsg, TxtPlain, 2, 7, 0, 0, 0, 'h', 'i'}},
	}
	for _, c := range cases {
		if !bytes.Equal(c.got, c.want) {
			t.Errorf("%s: got % x, want % x", c.name, c.got, c.want)
		}
	}
}

func le4(v uint32) []byte { return []byte{byte(v), byte(v >> 8), byte(v >> 16), byte(v >> 24)} }

func TestAppStartHasAFixedHeaderThenTheName(t *testing.T) {
	b := AppStart("HopLight")
	if len(b) != 8+len("HopLight") || b[0] != CmdAppStart || string(b[8:]) != "HopLight" {
		t.Errorf("% x", b)
	}
}

func TestSetAdvertNameTruncatesOnARuneBoundary(t *testing.T) {
	name := strings.Repeat("a", 30) + "é"
	b := SetAdvertName(name)[1:]
	if len(b) != 30 || strings.ContainsRune(string(b), 0xFFFD) {
		t.Errorf("split a multi-byte rune: % x", b)
	}
	if got := SetAdvertName("Hilltop")[1:]; string(got) != "Hilltop" {
		t.Errorf("short name changed: %q", got)
	}
}

func TestSetChannelLayout(t *testing.T) {
	var secret [16]byte
	for i := range secret {
		secret[i] = 0xA0 + byte(i)
	}
	b := SetChannel(1, strings.Repeat("n", 40), secret)
	if len(b) != 50 || b[1] != 1 || b[32] != 'n' || b[33] != 0 || !bytes.Equal(b[34:], secret[:]) {
		t.Errorf("layout wrong: % x", b)
	}
	if b[2+31] != 0 {
		t.Error("name is not NUL terminated within 31 bytes")
	}
}

func TestSendTxtMsgValidation(t *testing.T) {
	prefix := []byte{1, 2, 3, 4, 5, 6, 7}
	b, err := SendTxtMsg(TxtPlain, 1, 0x0A0B0C0D, prefix, "hi")
	if err != nil || !bytes.Equal(b, []byte{CmdSendTxtMsg, TxtPlain, 1, 0x0D, 0x0C, 0x0B, 0x0A, 1, 2, 3, 4, 5, 6, 'h', 'i'}) {
		t.Fatalf("% x, %v", b, err)
	}
	long := strings.Repeat("x", MaxTextLen)
	if _, err := SendTxtMsg(TxtPlain, 0, 0, prefix, long); err != nil {
		t.Errorf("maximum length refused: %v", err)
	}
	if _, err := SendTxtMsg(TxtPlain, 0, 0, prefix, long+"x"); err == nil {
		t.Error("over-long message accepted")
	}
	if _, err := SendTxtMsg(TxtPlain, 4, 0, prefix, long); err == nil {
		t.Error("retries must leave room for the attempt marker")
	}
	if _, err := SendTxtMsg(TxtPlain, 0, 0, prefix, ""); err == nil {
		t.Error("empty message accepted")
	}
	if _, err := SendTxtMsg(TxtPlain, 0, 0, prefix[:5], "hi"); err == nil {
		t.Error("short recipient prefix accepted")
	}
}

func TestSendTracePathValidation(t *testing.T) {
	b, err := SendTracePath(1, 2, 2, []byte{1, 2, 3, 4})
	if err != nil || b[9] != 1 || len(b) != 14 {
		t.Fatalf("% x, %v", b, err)
	}
	for _, size := range []int{0, 3, 16} {
		if _, err := SendTracePath(1, 2, size, []byte{1, 2, 3}); err == nil {
			t.Errorf("hash size %d accepted", size)
		}
	}
	if _, err := SendTracePath(1, 2, 2, []byte{1, 2, 3}); err == nil {
		t.Error("a path that is not a whole number of hops was accepted")
	}
	for name, hops := range map[string][]byte{"empty": nil, "too long for a frame": make([]byte, 170)} {
		if _, err := SendTracePath(1, 2, 1, hops); err == nil {
			t.Errorf("%s accepted", name)
		}
	}
}

func TestSendBinaryReqLimits(t *testing.T) {
	var pub [32]byte
	if _, err := SendBinaryReq(pub, nil); err == nil {
		t.Error("empty body accepted")
	}
	if _, err := SendBinaryReq(pub, make([]byte, 169)); err == nil {
		t.Error("body over 168 bytes accepted")
	}
	if b, err := SendBinaryReq(pub, make([]byte, 168)); err != nil || len(b) != 33+168 {
		t.Errorf("maximum body: %d, %v", len(b), err)
	}
}

func TestContactRoundTrip(t *testing.T) {
	in := &Contact{Type: AdvTypeRepeater, Flags: ContactFlagFavorite, OutPathLen: 0x42, OutPath: []byte{1, 2, 3, 4},
		Name: "Hilltop", LastAdvert: 1700000000, Lat: 51.5, Lon: -2.25, LastMod: 99}
	in.PublicKey[0], in.PublicKey[31] = 0xc0, 0xee
	b := EncodeContact(in)
	if len(b) != 148 || b[0] != CmdAddUpdateContact {
		t.Fatalf("len %d code %#x", len(b), b[0])
	}
	b[0] = RespContact
	out, err := ParseContact(b)
	if err != nil {
		t.Fatal(err)
	}
	if out.PublicKey != in.PublicKey || out.Type != in.Type || out.Flags != in.Flags || out.OutPathLen != in.OutPathLen ||
		!bytes.Equal(out.OutPath, in.OutPath) || out.Name != in.Name || out.LastAdvert != in.LastAdvert || out.Lat != in.Lat || out.Lon != in.Lon || out.LastMod != in.LastMod {
		t.Errorf("round trip changed the contact:\n in %+v\nout %+v", in, out)
	}
}

func TestParseContactToleratesShorterRecordsAndUnknownPaths(t *testing.T) {
	b := make([]byte, 132)
	b[35] = OutPathUnknown
	copy(b[100:], "Ridge")
	c, err := ParseContact(b)
	if err != nil || c.Name != "Ridge" || c.OutPath != nil || c.LastAdvert != 0 {
		t.Fatalf("%+v %v", c, err)
	}
	if _, err := ParseContact(b[:131]); !errors.Is(err, ErrShort) {
		t.Errorf("short record: %v", err)
	}
}

func TestEncodeContactNameCannotOverflowIntoTheAdvertTime(t *testing.T) {
	c := &Contact{Name: strings.Repeat("N", 60), LastAdvert: 0x01020304}
	b := EncodeContact(c)
	if b[131] != 0 || b[132] != 4 || b[135] != 1 {
		t.Errorf("name overran its field: % x", b[128:136])
	}
}

func TestParseSelfInfo(t *testing.T) {
	f := make([]byte, 58, 70)
	f[0], f[1], f[2], f[3] = RespSelfInfo, AdvTypeRepeater, 0xFE, 22
	f[4], f[35] = 0xc0, 0xee
	copy(f[36:], le4(uint32(0xFFFFFFFF-1_500_000+1))) // -1.5 degrees
	copy(f[40:], le4(2_250_000))
	f[44], f[45], f[46], f[47] = 2, 1, 2|1<<2|3<<4, 1
	copy(f[48:], le4(910525))
	copy(f[52:], le4(62500))
	f[56], f[57] = 7, 5
	f = append(f, "Hilltop"...)
	s, err := ParseSelfInfo(f)
	if err != nil {
		t.Fatal(err)
	}
	if s.TxPower != -2 || s.MaxTxPower != 22 || s.Lat != -1.5 || s.Lon != 2.25 || s.Name != "Hilltop" || !strings.HasPrefix(s.PublicKeyHex, "c0") || !strings.HasSuffix(s.PublicKeyHex, "ee") {
		t.Errorf("%+v", s)
	}
	if s.TelemetryBase != 2 || s.TelemetryLoc != 1 || s.TelemetryEnv != 3 || !s.AdvertLocShare || !s.ManualAdd || s.FreqKHz != 910525 || s.BandwidthHz != 62500 || s.SF != 7 || s.CR != 5 || s.MultiAcks != 2 {
		t.Errorf("%+v", s)
	}
	if _, err := ParseSelfInfo(f[:57]); !errors.Is(err, ErrShort) {
		t.Errorf("short: %v", err)
	}
	f[0] = RespOK
	if _, err := ParseSelfInfo(f); err == nil {
		t.Error("wrong frame code accepted")
	}
}

func TestParseDeviceInfoGrowsWithFirmware(t *testing.T) {
	old, err := ParseDeviceInfo([]byte{RespDeviceInfo, 3})
	if err != nil || old.FirmwareVerCode != 3 || old.Model != "" {
		t.Fatalf("%+v %v", old, err)
	}
	f := make([]byte, 82)
	f[0], f[1], f[2], f[3] = RespDeviceInfo, 9, 50, 40
	copy(f[8:], "19 Dec 2026")
	copy(f[20:], "Dev Board")
	copy(f[60:], "v1.9.0")
	f[80], f[81] = 1, 2
	d, err := ParseDeviceInfo(f)
	if err != nil {
		t.Fatal(err)
	}
	if d.MaxContacts != 100 || d.MaxChannels != 40 || d.Model != "Dev Board" || d.FirmwareVersion != "v1.9.0" || d.BuildDate != "19 Dec 2026" || !d.ClientRepeat || d.PathHashMode != 2 {
		t.Errorf("%+v", d)
	}
}

func TestParseSent(t *testing.T) {
	s, err := ParseSent(append([]byte{RespSent, 1}, append(le4(0xAABBCCDD), le4(5000)...)...))
	if err != nil || !s.Flood || s.Tag != 0xAABBCCDD || s.TimeoutMS != 5000 {
		t.Fatalf("%+v %v", s, err)
	}
	if _, err := ParseSent([]byte{RespSent, 1, 0}); err == nil {
		t.Error("short frame accepted")
	}
}

func TestParseContactMsg(t *testing.T) {
	body := append(append([]byte{1, 2, 3, 4, 5, 6, 0xFF, TxtPlain}, le4(77)...), "hello"...)
	m, err := ParseContactMsg(append([]byte{RespContactMsgRecv}, body...))
	if err != nil || m.SNR != nil || m.Text != "hello" || m.SenderTS != 77 || m.PathLen != 0xFF || !bytes.Equal(m.SenderPrefix, []byte{1, 2, 3, 4, 5, 6}) {
		t.Fatalf("%+v %v", m, err)
	}
	v3, err := ParseContactMsg(append([]byte{RespContactMsgRecvV3, 0xFB, 0, 0}, body...))
	if err != nil || v3.SNR == nil || *v3.SNR != -1.25 || v3.Text != "hello" {
		t.Fatalf("v3: %+v %v", v3, err)
	}
	signed := append(append([]byte{RespContactMsgRecv, 1, 2, 3, 4, 5, 6, 0, TxtSignedPlain}, le4(1)...), append([]byte{9, 8, 7, 6}, "post"...)...)
	p, err := ParseContactMsg(signed)
	if err != nil || !bytes.Equal(p.AuthorPrefix, []byte{9, 8, 7, 6}) || p.Text != "post" {
		t.Fatalf("signed: %+v %v", p, err)
	}
	if _, err := ParseContactMsg(signed[:16]); err == nil {
		t.Error("a signed message without its author prefix was accepted")
	}
	if _, err := ParseContactMsg(raw(RespContactMsgRecv, 1, 2)); err == nil {
		t.Error("short frame accepted")
	}
}

func TestParseContactMsgReplacesBrokenUTF8(t *testing.T) {
	f := append(append([]byte{RespContactMsgRecv, 1, 2, 3, 4, 5, 6, 0, 0}, le4(1)...), 'a', 0xC3)
	m, err := ParseContactMsg(f)
	if err != nil || m.Text != "a�" {
		t.Fatalf("%q %v", m.Text, err)
	}
}

func TestParseChannelMsg(t *testing.T) {
	m, err := ParseChannelMsg(append(append([]byte{RespChannelMsgRecv, 2, 1, TxtPlain}, le4(5)...), "Ridge: hello: world"...))
	if err != nil || m.Channel != 2 || m.Sender != "Ridge" || m.Text != "hello: world" || m.PathLen != 1 {
		t.Fatalf("%+v %v", m, err)
	}
	v3, err := ParseChannelMsg(append(append([]byte{RespChannelMsgRecvV3, 8, 0, 0, 3, 0xFF, TxtPlain}, le4(5)...), "no sender here"...))
	if err != nil || v3.Sender != "" || v3.Text != "no sender here" || v3.SNR == nil || *v3.SNR != 2 || v3.Channel != 3 {
		t.Fatalf("v3: %+v %v", v3, err)
	}
	if _, err := ParseChannelMsg([]byte{RespChannelMsgRecv, 1}); err == nil {
		t.Error("short frame accepted")
	}
}

func TestParseChannelInfo(t *testing.T) {
	f := make([]byte, 50)
	f[0], f[1] = RespChannelInfo, 4
	if c, err := ParseChannelInfo(f); err != nil || !c.Empty() || c.Index != 4 {
		t.Fatalf("empty slot: %+v %v", c, err)
	}
	copy(f[2:], "Local")
	f[49] = 0x7F
	c, _ := ParseChannelInfo(f)
	if c.Empty() || c.Name != "Local" || c.Secret[15] != 0x7F {
		t.Errorf("%+v", c)
	}
	if _, err := ParseChannelInfo(f[:49]); err == nil {
		t.Error("short frame accepted")
	}
}

func TestParseBattStorage(t *testing.T) {
	b, err := ParseBattStorage([]byte{RespBattAndStorage, 0x68, 0x10})
	if err != nil || b.BatteryMV != 4200 || b.StorageTotalKB != 0 {
		t.Fatalf("%+v %v", b, err)
	}
	full := append(append([]byte{RespBattAndStorage, 0x68, 0x10}, le4(100)...), le4(400)...)
	if b, _ = ParseBattStorage(full); b.StorageUsedKB != 100 || b.StorageTotalKB != 400 {
		t.Errorf("%+v", b)
	}
}

func TestParseStats(t *testing.T) {
	core, err := ParseStats(append(append([]byte{RespStats, StatsCore, 0x68, 0x10}, le4(3600)...), 2, 0, 5))
	if c, ok := core.(*CoreStats); err != nil || !ok || c.BatteryMV != 4200 || c.UptimeSecs != 3600 || c.ErrFlags != 2 || c.QueueLen != 5 {
		t.Fatalf("core: %+v %v", core, err)
	}
	radio, err := ParseStats(append(append([]byte{RespStats, StatsRadio, 0x90, 0xFF, 0xA6, 0xF6}, le4(10)...), le4(20)...))
	if r, ok := radio.(*RadioStats); err != nil || !ok || r.NoiseFloor != -112 || r.LastRSSI != -90 || r.LastSNR != -2.5 || r.TxAirSecs != 10 || r.RxAirSecs != 20 {
		t.Fatalf("radio: %+v %v", radio, err)
	}
	pk := []byte{RespStats, StatsPackets}
	for i := uint32(1); i <= 6; i++ {
		pk = append(pk, le4(i)...)
	}
	short, err := ParseStats(pk)
	if p, ok := short.(*PacketStats); err != nil || !ok || p.Recv != 1 || p.RecvDirect != 6 || p.RecvErrors != 0 {
		t.Fatalf("packets: %+v %v", short, err)
	}
	long, _ := ParseStats(append(pk, le4(7)...))
	if long.(*PacketStats).RecvErrors != 7 {
		t.Error("recv errors not read from newer firmware")
	}
	for _, f := range [][]byte{{RespStats}, {RespStats, StatsCore, 1}, {RespStats, StatsRadio, 1}, {RespStats, StatsPackets, 1}, {RespStats, 9}} {
		if _, err := ParseStats(f); err == nil {
			t.Errorf("% x accepted", f)
		}
	}
}

func TestParseTraceData(t *testing.T) {
	f := append([]byte{PushTraceData, 0, 2, 0}, append(le4(11), le4(22)...)...)
	f = append(f, 0xc0, 0xb0, 20, 0xF8, 8)
	td, err := ParseTraceData(f)
	if err != nil || td.Tag != 11 || td.AuthCode != 22 || td.HashSize != 1 || len(td.Hops) != 2 || td.Hops[1] != "b0" {
		t.Fatalf("%+v %v", td, err)
	}
	if len(td.SNRs) != 3 || td.SNRs[0] != 5 || td.SNRs[1] != -2 || td.SNRs[2] != 2 {
		t.Errorf("SNRs %v: one per repeater plus the final hop", td.SNRs)
	}
	if _, err := ParseTraceData(f[:13]); err == nil {
		t.Error("hops cut short were accepted")
	}
}

func TestParsePathDiscovery(t *testing.T) {
	f := []byte{PushPathDiscoveryResponse, 0, 1, 2, 3, 4, 5, 6, 0x02, 0xaa, 0xbb, 0x01, 0xcc}
	p, err := ParsePathDiscovery(f)
	if err != nil || !bytes.Equal(p.OutPath, []byte{0xaa, 0xbb}) || !bytes.Equal(p.InPath, []byte{0xcc}) || !bytes.Equal(p.Prefix, []byte{1, 2, 3, 4, 5, 6}) {
		t.Fatalf("%+v %v", p, err)
	}
	if _, err := ParsePathDiscovery(f[:10]); err == nil {
		t.Error("out path cut short was accepted")
	}
	direct, err := ParsePathDiscovery([]byte{PushPathDiscoveryResponse, 0, 1, 2, 3, 4, 5, 6, OutPathUnknown, 0})
	if err != nil || len(direct.OutPath) != 0 {
		t.Errorf("unknown out path: %+v %v", direct, err)
	}
}

func TestParseLogin(t *testing.T) {
	prefix := []byte{1, 2, 3, 4, 5, 6}
	basic := append([]byte{PushLoginSuccess, 1}, prefix...)
	r, err := ParseLogin(basic)
	if err != nil || !r.OK || !r.IsAdmin || r.HasACL {
		t.Fatalf("%+v %v", r, err)
	}
	full := append(append(append([]byte{PushLoginSuccess, 0}, prefix...), le4(42)...), 0x02, 7)
	r, _ = ParseLogin(full)
	if r.IsAdmin || !r.HasACL || r.Permissions != 2 || r.ServerTS != 42 || r.FwLevel != 7 {
		t.Errorf("ACL byte must decide the role: %+v", r)
	}
	full[12] = 0x03
	if r, _ = ParseLogin(full); !r.IsAdmin {
		t.Error("ACL 3 is admin")
	}
	fail, _ := ParseLogin(append([]byte{PushLoginFail, 0}, prefix...))
	if fail.OK {
		t.Error("login failure parsed as success")
	}
	if _, err := ParseLogin([]byte{PushStatusResponse, 0, 1, 2, 3, 4, 5, 6}); err == nil {
		t.Error("another push accepted as a login result")
	}
}

func TestParsePrefixedAndBinaryResponse(t *testing.T) {
	p, err := ParsePrefixed([]byte{PushStatusResponse, 0, 1, 2, 3, 4, 5, 6, 9, 9})
	if err != nil || !bytes.Equal(p.Body, []byte{9, 9}) || p.Prefix[5] != 6 {
		t.Fatalf("%+v %v", p, err)
	}
	if _, err := ParsePrefixed([]byte{PushStatusResponse, 0, 1}); err == nil {
		t.Error("short frame accepted")
	}
	b, err := ParseBinaryResponse(append([]byte{PushBinaryResponse, 0}, append(le4(5), 1, 2)...))
	if err != nil || b.Tag != 5 || !bytes.Equal(b.Body, []byte{1, 2}) {
		t.Fatalf("%+v %v", b, err)
	}
}

func TestParsedBodiesDoNotAliasTheInputFrame(t *testing.T) {
	f := []byte{PushStatusResponse, 0, 1, 2, 3, 4, 5, 6, 9}
	p, _ := ParsePrefixed(f)
	f[2], f[8] = 0xFF, 0xFF
	if p.Prefix[0] != 1 || p.Body[0] != 9 {
		t.Error("the frame buffer is reused by the reader; parsed values must be copies")
	}
}

func TestCodeHelpers(t *testing.T) {
	if !IsPush(PushLoginSuccess) || IsPush(RespOK) {
		t.Error("IsPush")
	}
	for typ, want := range map[byte]string{AdvTypeChat: "chat", AdvTypeRepeater: "repeater", AdvTypeRoom: "room", AdvTypeSensor: "sensor", AdvTypeNone: "unknown", 9: "unknown"} {
		if AdvTypeName(typ) != want {
			t.Errorf("AdvTypeName(%d) = %s", typ, AdvTypeName(typ))
		}
	}
}

func TestParseAllowedRepeatFreq(t *testing.T) {
	f := append([]byte{RespAllowedRepeatFreq}, le4(902000)...)
	f = append(f, le4(928000)...)
	f = append(f, le4(869495)...)
	f = append(f, le4(869495)...)
	got, err := ParseAllowedRepeatFreq(f)
	want := []FreqRange{{LowKHz: 902000, HighKHz: 928000}, {LowKHz: 869495, HighKHz: 869495}}
	if err != nil || len(got) != 2 || got[0] != want[0] || got[1] != want[1] {
		t.Fatalf("got %v, %v", got, err)
	}
	if got, err := ParseAllowedRepeatFreq(append(f, 1, 2, 3)); err != nil || len(got) != 2 {
		t.Fatalf("a trailing partial range is ignored: %v, %v", got, err)
	}
	if got, err := ParseAllowedRepeatFreq([]byte{RespAllowedRepeatFreq}); err != nil || len(got) != 0 {
		t.Fatalf("empty list: %v, %v", got, err)
	}
	if _, err := ParseAllowedRepeatFreq([]byte{RespOK}); err == nil {
		t.Fatal("a reply of the wrong type was accepted")
	}
	if _, err := ParseAllowedRepeatFreq(nil); err == nil {
		t.Fatal("an empty frame was accepted")
	}
}

func TestFreqRangeContains(t *testing.T) {
	r := []FreqRange{{LowKHz: 902000, HighKHz: 928000}, {LowKHz: 869495, HighKHz: 869495}}
	for f, want := range map[uint32]bool{902000: true, 915000: true, 928000: true, 928001: false, 869495: true, 869496: false, 433000: false} {
		if got := FreqAllowed(r, f); got != want {
			t.Errorf("FreqAllowed(%d) = %v, want %v", f, got, want)
		}
	}
}

func TestAdvertPathView(t *testing.T) {
	// two hops of two-byte hashes: encoded length 0x40|2
	f := append([]byte{RespAdvertPath}, le4(1700000000)...)
	f = append(f, 0x42, 0xAA, 0xBB, 0xCC, 0xDD)
	a, err := ParseAdvertPath(f)
	if err != nil {
		t.Fatal(err)
	}
	v := a.View()
	if v.RecvTS != 1700000000 || v.HashSize != 2 || len(v.Hops) != 2 || v.Hops[0] != "aabb" || v.Hops[1] != "ccdd" {
		t.Fatalf("view %+v", v)
	}
	direct, err := ParseAdvertPath(append(append([]byte{RespAdvertPath}, le4(5)...), 0))
	if err != nil {
		t.Fatal(err)
	}
	if v := direct.View(); v.Hops == nil || len(v.Hops) != 0 || v.HashSize != 1 {
		t.Fatalf("direct view %+v (hops must be an empty list, not null)", v)
	}
}

// A value read from the radio and written back must not change: the radio
// stores milli-units, and the float conversion must not truncate.
func TestTuningParamsRoundTripEveryMilliUnit(t *testing.T) {
	for m := uint32(0); m <= 1000000; m++ {
		got, err := ParseTuningParams(append([]byte{RespTuningParams}, SetTuningParams(float64(m)/1000, float64(m)/1000)[1:]...))
		if err != nil {
			t.Fatal(err)
		}
		want := float64(m) / 1000
		if got.RxDelayBase != want || got.AirtimeFactor != want {
			t.Fatalf("%d milli-units came back as %v / %v", m, got.RxDelayBase, got.AirtimeFactor)
		}
	}
}
