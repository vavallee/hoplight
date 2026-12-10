// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package packet

import (
	"encoding/hex"
	"strings"
	"testing"
)

// Vectors from the packet-format spec §9 (real captures copied from Remote
// Terminal's test suite plus synthetic ones checked by an independent harness).

func mustHex(t *testing.T, s string) []byte {
	t.Helper()
	b, err := hex.DecodeString(strings.ReplaceAll(s, " ", ""))
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func TestGroupTextHashtag(t *testing.T) {
	raw := mustHex(t, "1500E69C7A89DD0AF6A2D69F5823B88F9720731E4B887C56932BF889255D8D926D99195927144323A42DD8A158F878B518B8304DF55E80501C7D02A9FFD578D3518283156BBA257BF8413E80A237393B2E4149BBBC864371140A9BBC4E23EB9BF203EF0D029214B3E3AAC3C0295690ACDB89A28619E7E5F22C83E16073AD679D25FA904D07E5ACF1DB5A7C77D7E1719FB9AE5BF55541EE0D7F59ED890E12CF0FEED6700818")
	p, err := Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	if p.Route != RouteFlood || p.Type != TypeGrpTxt || p.PathHops != 0 {
		t.Fatalf("framing: %+v", p)
	}
	if p.Hash != "B343690851AA8133" {
		t.Fatalf("hash %s", p.Hash)
	}
	key := HashtagChannelKey("#six77")
	if hex.EncodeToString(key[:]) != "7aba109edcf304a84433cb71d0f3ab73" {
		t.Fatalf("key %x", key)
	}
	g, err := SplitGroup(p.Payload)
	if err != nil {
		t.Fatal(err)
	}
	if g.ChannelHash != ChannelHash(key[:]) || g.ChannelHash != 0xE6 {
		t.Fatalf("chan hash %x", g.ChannelHash)
	}
	pt, err := MACThenDecrypt(key[:], g.MAC, g.CT)
	if err != nil {
		t.Fatal(err)
	}
	gt, err := ParseGroupText(pt)
	if err != nil {
		t.Fatal(err)
	}
	if gt.Timestamp != 1766604717 || gt.Sender != "Flightless🥝" || !strings.HasPrefix(gt.Text, "hello there;") {
		t.Fatalf("decoded %+v", gt)
	}
}

func TestGroupTextMultiByteHops(t *testing.T) {
	raw := mustHex(t, "15833fa002860ccae0eed9ca78b9ab0775d477c1f6490a398bf4edc75240")
	p, err := Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	if p.PathHashSize != 3 || p.PathHops != 3 || strings.Join(p.PathHex(), ",") != "3fa002,860cca,e0eed9" {
		t.Fatalf("path %+v %v", p, p.PathHex())
	}
	if p.Hash != "D6FC7DD34DFD54AD" {
		t.Fatalf("hash %s", p.Hash)
	}
	key := HashtagChannelKey("#bot")
	g, _ := SplitGroup(p.Payload)
	pt, err := MACThenDecrypt(key[:], g.MAC, g.CT)
	if err != nil {
		t.Fatal(err)
	}
	gt, _ := ParseGroupText(pt)
	if gt.Sender != "Roy B V4" || gt.Text != "P" {
		t.Fatalf("%+v", gt)
	}
}

func TestPublicChannelHash(t *testing.T) {
	psk := mustHex(t, "8b3387e9c5cdea6ac9e5edbaa115cd72")
	if ChannelHash(psk) != 0x11 {
		t.Fatal("public channel hash")
	}
}

var (
	c1prv = "1808C3512F063796E492B9FA101A7A6239F14E71F8D1D5AD086E8E228ED0A076D5ED26C82C6E64ABF1954336E42CF68E4AB288A4D38E40ED0F5870FED95C1DEB"
	c1pub = "a1b2c3d3ba9f5fa8705b9845fe11cc6f01d1d49caaf4d122ac7121663c5beec7"
	c2prv = "58BA1940E97099CBB4357C62CE9C7F4B245C94C90D722E67201B989F9FEACF7B77ACADDB84438514022BDB0FC3140C2501859BE1772AC7B8C7E41DC0F40490A1"
	c2pub = "face123334789e2b81519afdbc39a3c9eb7ea3457ad367d3243597a484847e46"
)

func key64(t *testing.T, s string) PrivateKey {
	var k PrivateKey
	copy(k[:], mustHex(t, s))
	return k
}

func pub32(t *testing.T, s string) [32]byte {
	var k [32]byte
	copy(k[:], mustHex(t, s))
	return k
}

func TestKeysAndECDH(t *testing.T) {
	k1, k2 := key64(t, c1prv), key64(t, c2prv)
	p1, err := k1.PublicKey()
	if err != nil || hex.EncodeToString(p1[:]) != c1pub {
		t.Fatalf("pub1 %x %v", p1, err)
	}
	s12, err := SharedSecret(k1, pub32(t, c2pub))
	if err != nil {
		t.Fatal(err)
	}
	s21, _ := SharedSecret(k2, pub32(t, c1pub))
	if s12 != s21 || hex.EncodeToString(s12[:]) != "b2e43165100e2e87718a4a92e80db68a61ee1a37b5fe2e20f8033f002dda9a01" {
		t.Fatalf("secret %x %x", s12, s21)
	}
}

func TestDirectMessageAndAck(t *testing.T) {
	raw := mustHex(t, "0900FAA1295471ADB44A98B13CA528A4B5C4FBC29B4DA3CED477519B2FBD8FD5467C31E5D58B")
	p, err := Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	if p.Hash != "38F8CC08DF8BCBC7" {
		t.Fatalf("hash %s", p.Hash)
	}
	d, err := SplitDatagram(p.Payload)
	if err != nil {
		t.Fatal(err)
	}
	if d.Dest != 0xFA || d.Src != 0xA1 {
		t.Fatalf("hashes %x %x", d.Dest, d.Src)
	}
	secret, _ := SharedSecret(key64(t, c2prv), pub32(t, c1pub))
	pt, err := MACThenDecrypt(secret[:], d.MAC, d.CT)
	if err != nil {
		t.Fatal(err)
	}
	m, err := ParseTxtMsg(pt)
	if err != nil {
		t.Fatal(err)
	}
	if m.Timestamp != 1768611452 || m.Text != "Hello there, Mr. Face!" || m.TxtType != 0 {
		t.Fatalf("%+v", m)
	}
	ack := AckCRC(m.Timestamp, m.Flags, m.TextBytes, pub32(t, c1pub))
	if got := hex.EncodeToString([]byte{byte(ack), byte(ack >> 8), byte(ack >> 16), byte(ack >> 24)}); got != "3a64ff83" {
		t.Fatalf("ack %s", got)
	}
}

func TestAdvertRepeaterWithLocation(t *testing.T) {
	raw := mustHex(t, "1106538B1CD273868576DC7F679B493F9AB5AC316173E1A56D3388BC3BA75F583F63AB0D1BA2A8ABD0BC6669DBF719E67E4C8517BA4E0D6F8C96A323E9D13A77F2630DED965A5C17C3EC6ED1601EEFE857749DA24E9F39CBEACD722C3708F433DB5FA9BAF0BAF9BC5B1241069290FEEB029A839EF843616E204F204D657368203220F09FA5AB")
	p, err := Parse(raw)
	if err != nil {
		t.Fatal(err)
	}
	if p.Hash != "01EEEEB8A6444690" || strings.Join(p.PathHex(), "") != "538b1cd27386" {
		t.Fatalf("hash %s path %v", p.Hash, p.PathHex())
	}
	a, err := DecodeAdvert(p.Payload)
	if err != nil {
		t.Fatal(err)
	}
	if !a.SigValid || a.NodeType != 2 || a.Name != "Can O Mesh 2 🥫" || a.Lat == nil || *a.Lat != 49.02056 || *a.Lon != -123.82935 {
		t.Fatalf("%+v", a)
	}
	// Tampering must break the signature.
	bad := append([]byte(nil), p.Payload...)
	bad[40] ^= 1
	if VerifyAdvert(bad) {
		t.Fatal("tampered advert verified")
	}
}

func TestTraceHash(t *testing.T) {
	p, err := Parse(mustHex(t, "260233277e17b0f300000000007df6"))
	if err != nil {
		t.Fatal(err)
	}
	if p.Hash != "D8A9273D999F6227" {
		t.Fatalf("hash %s", p.Hash)
	}
	tr, err := DecodeTrace(p)
	if err != nil {
		t.Fatal(err)
	}
	if tr.Tag != 0xf3b0177e || !tr.Complete || len(tr.SNRs) != 2 || tr.SNRs[0] != 12.75 || tr.SNRs[1] != 9.75 {
		t.Fatalf("%+v", tr)
	}
}

func TestRegionCode(t *testing.T) {
	raw := mustHex(t, "1500E69C7A89DD0AF6A2D69F5823B88F9720731E4B887C56932BF889255D8D926D99195927144323A42DD8A158F878B518B8304DF55E80501C7D02A9FFD578D3518283156BBA257BF8413E80A237393B2E4149BBBC864371140A9BBC4E23EB9BF203EF0D029214B3E3AAC3C0295690ACDB89A28619E7E5F22C83E16073AD679D25FA904D07E5ACF1DB5A7C77D7E1719FB9AE5BF55541EE0D7F59ED890E12CF0FEED6700818")
	p, _ := Parse(raw)
	if c := RegionCode(RegionKey("nl-gr"), p.Type, p.Payload); c != 0xE66C {
		t.Fatalf("code %04x", c)
	}
	if c := RegionCode(RegionKey("NL-GR"), p.Type, p.Payload); c != 0xB807 {
		t.Fatalf("case-sensitive code %04x", c)
	}
}

func TestTransportFraming(t *testing.T) {
	p, err := Parse(mustHex(t, "14740A000042ABCD123411F8DF48F4884524F1FDD7EAD13790FCA6E1EC5BE4E2761C62B2464FD9DDF422CD3FD3"))
	if err != nil {
		t.Fatal(err)
	}
	if !p.HasTransport || p.Transport[0] != 0x0A74 || p.PathHashSize != 2 || p.Hash != "AB3A3D87B7E9408E" {
		t.Fatalf("%+v", p)
	}
}

func TestInvalidPackets(t *testing.T) {
	for _, s := range []string{"", "10", "0942aabb", "09c1aabbcc", "09bf" + strings.Repeat("00", 200), "0902aabb"} {
		if _, err := Parse(mustHex(t, s)); err == nil {
			t.Errorf("%s parsed", s)
		}
	}
}

func TestPathReturnWithAck(t *testing.T) {
	secret := make([]byte, 32)
	for i := range secret {
		secret[i] = byte(i)
	}
	pt := mustHex(t, "42aabbccdd0301020304")
	mac, ct := EncryptThenMAC(secret, pt)
	got, err := MACThenDecrypt(secret, mac, ct)
	if err != nil {
		t.Fatal(err)
	}
	r, err := ParsePathReturn(got)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Join(r.Hops, ",") != "aabb,ccdd" || r.ExtraType != TypeAck || r.AckCRC == nil || *r.AckCRC != 0x04030201 {
		t.Fatalf("%+v", r)
	}
}
