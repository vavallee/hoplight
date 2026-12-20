// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package lora

import "testing"

func TestDecodeLimitDB(t *testing.T) {
	want := map[uint8]float64{5: -2.5, 6: -5, 7: -7.5, 8: -10, 9: -12.5, 10: -15, 11: -17.5, 12: -20}
	for sf, db := range want {
		got, ok := DecodeLimitDB(sf)
		if !ok || got != db {
			t.Errorf("SF%d: got %v %v, want %v", sf, got, ok, db)
		}
	}
	for _, sf := range []uint8{0, 4, 13} {
		if _, ok := DecodeLimitDB(sf); ok {
			t.Errorf("SF%d should have no limit", sf)
		}
	}
}

func TestLimitsTableOrderedAndComplete(t *testing.T) {
	ls := Limits()
	if len(ls) != 8 || ls[0].SF != 5 || ls[7].SF != 12 {
		t.Fatalf("table: %+v", ls)
	}
	for i := 1; i < len(ls); i++ {
		if ls[i].SF != ls[i-1].SF+1 || ls[i].SNRLimitDB >= ls[i-1].SNRLimitDB {
			t.Errorf("row %d out of order: %+v", i, ls[i])
		}
	}
	ls[0].SNRLimitDB = 99 // a copy: mutating it must not change the table
	if got, _ := DecodeLimitDB(5); got != -2.5 {
		t.Errorf("table was mutated: %v", got)
	}
}

func TestMarginDB(t *testing.T) {
	if m, ok := MarginDB(-2, 7); !ok || m != 5.5 {
		t.Errorf("margin: %v %v", m, ok)
	}
	if _, ok := MarginDB(0, 13); ok {
		t.Error("unknown SF gave a margin")
	}
}
