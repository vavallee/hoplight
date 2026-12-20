// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package protocol

import (
	"bytes"
	"testing"
)

func TestAnonReqBody(t *testing.T) {
	// Out path A,B,C (one-byte hashes): the reply path is C,B,A, same encoding.
	got, err := AnonReqBody(AnonReqOwner, 3, []byte{0xAA, 0xBB, 0xCC})
	if err != nil || !bytes.Equal(got, []byte{AnonReqOwner, 3, 0xCC, 0xBB, 0xAA}) {
		t.Fatalf("one-byte hashes: %x, %v", got, err)
	}
	// Two-byte hashes are reversed per hop, not per byte.
	got, err = AnonReqBody(AnonReqRegions, 0x42, []byte{0x11, 0x22, 0x33, 0x44})
	if err != nil || !bytes.Equal(got, []byte{AnonReqRegions, 0x42, 0x33, 0x44, 0x11, 0x22}) {
		t.Fatalf("two-byte hashes: %x, %v", got, err)
	}
	// A zero-hop path stays empty.
	got, err = AnonReqBody(AnonReqBasic, 0, nil)
	if err != nil || !bytes.Equal(got, []byte{AnonReqBasic, 0}) {
		t.Fatalf("direct: %x, %v", got, err)
	}
	for name, c := range map[string]struct {
		kind, enc byte
		path      []byte
	}{
		"unknown path":     {AnonReqBasic, OutPathUnknown, nil},
		"path too short":   {AnonReqBasic, 2, []byte{1}},
		"path too long":    {AnonReqBasic, 1, []byte{1, 2}},
		"reserved size":    {AnonReqBasic, 0xC1, []byte{1, 2, 3, 4}},
		"unknown kind":     {0x00, 0, nil},
		"password-looking": {'a', 0, nil},
	} {
		if _, err := AnonReqBody(c.kind, c.enc, c.path); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

func TestParseAnonResponses(t *testing.T) {
	body := func(payload string) []byte { return append(le4(1700000000), payload...) }

	r, err := ParseAnonRegions(body("*,pine,hill"))
	if err != nil || r.ServerTime != 1700000000 || !r.Wildcard || len(r.Regions) != 2 || r.Regions[0] != "pine" || r.Regions[1] != "hill" {
		t.Fatalf("regions %+v %v", r, err)
	}
	r, err = ParseAnonRegions(body("pine"))
	if err != nil || r.Wildcard || len(r.Regions) != 1 {
		t.Fatalf("regions without wildcard %+v %v", r, err)
	}
	r, err = ParseAnonRegions(body(""))
	if err != nil || r.Wildcard || r.Regions == nil || len(r.Regions) != 0 {
		t.Fatalf("empty regions %+v %v (want an empty list, not null)", r, err)
	}

	o, err := ParseAnonOwner(body("Pine Hill RPT\nCall me\non the radio\x00"))
	if err != nil || o.ServerTime != 1700000000 || o.Name != "Pine Hill RPT" || o.Owner != "Call me\non the radio" {
		t.Fatalf("owner %+v %v", o, err)
	}
	if o, err = ParseAnonOwner(body("Only Name")); err != nil || o.Name != "Only Name" || o.Owner != "" {
		t.Fatalf("owner without text %+v %v", o, err)
	}

	b, err := ParseAnonBasic(append(le4(1700000000), 0))
	if err != nil || b.ServerTime != 1700000000 || b.Disabled || b.Bridge != "" {
		t.Fatalf("basic %+v %v", b, err)
	}
	if b, _ = ParseAnonBasic(append(le4(5), 0x80|0x03)); !b.Disabled || b.Bridge != "espnow" {
		t.Fatalf("basic features %+v", b)
	}
	if b, _ = ParseAnonBasic(append(le4(5), 0x01)); b.Bridge != "uart" {
		t.Fatalf("basic uart %+v", b)
	}

	for name, fn := range map[string]func([]byte) error{
		"regions": func(b []byte) error { _, err := ParseAnonRegions(b); return err },
		"owner":   func(b []byte) error { _, err := ParseAnonOwner(b); return err },
		"basic":   func(b []byte) error { _, err := ParseAnonBasic(b); return err },
	} {
		if fn([]byte{1, 2, 3}) == nil {
			t.Errorf("%s: a body shorter than the server time was accepted", name)
		}
	}
	if _, err := ParseAnonBasic(le4(5)); err == nil {
		t.Error("basic: a body without the features byte was accepted")
	}
}
