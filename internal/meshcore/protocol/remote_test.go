// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package protocol

import (
	"bytes"
	"testing"
)

func statusBody(tail ...byte) []byte {
	b := make([]byte, 48, 48+len(tail))
	copy(b[0:], []byte{0x68, 0x10, 3, 0, 0x90, 0xFF, 0xA6, 0xFF})
	copy(b[8:], le4(1000))
	copy(b[12:], le4(500))
	copy(b[20:], le4(86400))
	copy(b[40:], []byte{2, 0, 0xF6, 0xFF, 4, 0, 5, 0})
	return append(b, tail...)
}

func TestParseRepeaterStatus(t *testing.T) {
	s, err := ParseRepeaterStatus(statusBody(), false)
	if err != nil {
		t.Fatal(err)
	}
	if s.BatteryMV != 4200 || s.TxQueueLen != 3 || s.NoiseFloor != -112 || s.LastRSSI != -90 || s.PacketsRecv != 1000 || s.PacketsSent != 500 ||
		s.UptimeSecs != 86400 || s.ErrEvents != 2 || s.LastSNR != -2.5 || s.DirectDups != 4 || s.FloodDups != 5 {
		t.Errorf("%+v", s)
	}
	if s.RxAirSecs != nil || s.RecvErrors != nil || s.Posted != nil {
		t.Error("optional tail present in a 48 byte body")
	}
}

func TestParseRepeaterStatusTailDependsOnNodeKind(t *testing.T) {
	tail := append(le4(70), le4(9)...)
	rep, _ := ParseRepeaterStatus(statusBody(tail...), false)
	if rep.RxAirSecs == nil || *rep.RxAirSecs != 70 || rep.RecvErrors == nil || *rep.RecvErrors != 9 || rep.Posted != nil {
		t.Errorf("repeater tail: %+v", rep)
	}
	room, _ := ParseRepeaterStatus(statusBody(3, 0, 4, 0), true)
	if room.Posted == nil || *room.Posted != 3 || *room.PostPush != 4 || room.RxAirSecs != nil {
		t.Errorf("room tail: %+v", room)
	}
	aesPadded, _ := ParseRepeaterStatus(statusBody(make([]byte, 5)...), false)
	if aesPadded.RxAirSecs == nil || aesPadded.RecvErrors != nil {
		t.Error("padding must not be read as a field")
	}
	if _, err := ParseRepeaterStatus(statusBody()[:47], false); err == nil {
		t.Error("short body accepted")
	}
}

func TestParseNeighbours(t *testing.T) {
	b := append([]byte{5, 0, 2, 0}, 0xc0, 0xff)
	b = append(b, le4(30)...)
	b = append(b, 0x14, 0xb0, 0xb0)
	b = append(b, le4(90)...)
	b = append(b, 0xF8)
	p, err := ParseNeighbours(b, 2)
	if err != nil || p.Total != 5 || len(p.Entries) != 2 {
		t.Fatalf("%+v %v", p, err)
	}
	if e := p.Entries[0]; e.Prefix != "c0ff" || e.HeardSecsAgo != 30 || e.SNR != 5 {
		t.Errorf("%+v", e)
	}
	if e := p.Entries[1]; e.Prefix != "b0b0" || e.SNR != -2 {
		t.Errorf("%+v", e)
	}
	if p, _ := ParseNeighbours(b[:len(b)-3], 2); len(p.Entries) != 1 {
		t.Errorf("a cut-off entry must be dropped, got %d", len(p.Entries))
	}
	if _, err := ParseNeighbours([]byte{1, 0}, 2); err == nil {
		t.Error("short body accepted")
	}
}

func TestParseACLStopsAtTheFirstEmptySlot(t *testing.T) {
	b := []byte{1, 2, 3, 4, 5, 6, 3, 6, 5, 4, 3, 2, 1, 1, 0, 0, 0, 0, 0, 0, 0, 9, 9, 9, 9, 9, 9, 3}
	acl := ParseACL(b)
	if len(acl) != 2 || acl[0].Role != "admin" || acl[1].Role != "read-only" || acl[0].Prefix != "010203040506" {
		t.Fatalf("%+v", acl)
	}
	if RoleName(0) != "guest" || RoleName(2) != "read-write" || RoleName(0x83) != "admin" {
		t.Error("RoleName must look at the low two bits only")
	}
	if len(ParseACL(nil)) != 0 {
		t.Error("empty ACL")
	}
}

func TestParseOwnerInfo(t *testing.T) {
	o := ParseOwnerInfo([]byte("v1.9.0\nHilltop\nline one\nline two\x00\x00"))
	if o.FirmwareVersion != "v1.9.0" || o.Name != "Hilltop" || o.Owner != "line one\nline two" {
		t.Errorf("%+v", o)
	}
	if o := ParseOwnerInfo([]byte("v1")); o.Name != "" || o.FirmwareVersion != "v1" {
		t.Errorf("%+v", o)
	}
}

func TestParseLPP(t *testing.T) {
	b := []byte{
		1, 103, 0x01, 0x0F, // temperature 27.1
		1, 104, 120, // humidity 60 %
		2, 103, 0xFF, 0x9C, // -10.0
		3, 136, 0x04, 0xCB, 0x2C, 0xFF, 0x6D, 0x74, 0x00, 0x03, 0xE8, // gps
		0, 0, 0, // AES padding
		9, 103, 0, 1, // must not be read after the padding
	}
	v := ParseLPP(b)
	if len(v) != 4 {
		t.Fatalf("%d values: %+v", len(v), v)
	}
	if v[0].Name != "temperature" || v[0].Value != 27.1 || v[0].Unit != "°C" {
		t.Errorf("%+v", v[0])
	}
	if v[1].Name != "humidity" || v[1].Value != 60.0 {
		t.Errorf("%+v", v[1])
	}
	if v[2].Value != -10.0 {
		t.Errorf("negative temperature: %+v", v[2])
	}
	gps := v[3].Value.(map[string]float64)
	if v[3].Name != "gps" || gps["lat"] != 31.4156 || gps["alt"] != 10 {
		t.Errorf("%+v", v[3])
	}
}

func TestParseLPPStopsOnUnknownOrTruncatedRecords(t *testing.T) {
	if got := ParseLPP([]byte{1, 103, 0, 1, 2, 250, 1, 1, 103, 0, 1}); len(got) != 1 {
		t.Errorf("unknown type must end parsing: %+v", got)
	}
	if got := ParseLPP([]byte{1, 103, 0}); len(got) != 0 {
		t.Errorf("truncated record: %+v", got)
	}
	if got := ParseLPP([]byte{1, 136, 1, 2, 3}); len(got) != 0 {
		t.Errorf("truncated gps: %+v", got)
	}
	acc := ParseLPP([]byte{4, 113, 0x03, 0xE8, 0xFC, 0x18, 0, 0})
	if len(acc) != 1 || acc[0].Value.(map[string]float64)["x"] != 1 || acc[0].Value.(map[string]float64)["y"] != -1 {
		t.Errorf("accelerometer: %+v", acc)
	}
	if rgb := ParseLPP([]byte{5, 135, 1, 2, 3}); len(rgb) != 1 || rgb[0].Value.(map[string]int)["b"] != 3 {
		t.Errorf("colour: %+v", rgb)
	}
}

func TestPutU32IsLittleEndian(t *testing.T) {
	if !bytes.Equal(PutU32(0x01020304), []byte{4, 3, 2, 1}) {
		t.Fatal("wrong byte order")
	}
}
