// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package store

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"
)

func TestMarkerCreateListUpdateDelete(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	t0 := time.Date(2026, 12, 1, 10, 0, 0, 0, time.UTC)
	uid := int64(7)

	a, err := s.CreateMarker(ctx, Marker{PublicKey: keyHilltop, At: t0, Kind: "antenna", Label: "Moved 2 m east", CreatedBy: &uid,
		Readings: json.RawMessage(`{"snr_db":4.5,"rssi_dbm":-97}`)})
	if err != nil || a.ID == 0 || !a.At.Equal(t0) || a.CreatedBy == nil || *a.CreatedBy != 7 {
		t.Fatalf("create: %+v %v", a, err)
	}
	if _, err := s.CreateMarker(ctx, Marker{PublicKey: keyHilltop, At: t0.Add(time.Hour), Kind: "power", Label: "Solar panel swapped", Note: "20 W"}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateMarker(ctx, Marker{PublicKey: keyRidge, At: t0, Kind: "note", Label: "other node"}); err != nil {
		t.Fatal(err)
	}

	all, err := s.ListMarkers(ctx, keyHilltop, time.Time{}, time.Time{})
	if err != nil || len(all) != 2 || all[0].Kind != "antenna" || all[1].Kind != "power" {
		t.Fatalf("list: %+v %v", all, err)
	}
	if string(all[0].Readings) != `{"snr_db":4.5,"rssi_dbm":-97}` {
		t.Errorf("readings: %s", all[0].Readings)
	}
	if all[1].Readings != nil {
		t.Errorf("absent readings should stay nil: %s", all[1].Readings)
	}
	rng, _ := s.ListMarkers(ctx, keyHilltop, t0.Add(30*time.Minute), t0.Add(2*time.Hour))
	if len(rng) != 1 || rng[0].Kind != "power" {
		t.Errorf("range: %+v", rng)
	}
	if rng, _ = s.ListMarkers(ctx, keyHilltop, t0, t0); len(rng) != 1 {
		t.Errorf("from and to are inclusive: %+v", rng)
	}

	lbl, note := "Moved 3 m east", "rechecked"
	up, err := s.UpdateMarker(ctx, keyHilltop, a.ID, MarkerPatch{Label: &lbl, Note: &note})
	if err != nil || up.Label != lbl || up.Note != note || up.Kind != "antenna" {
		t.Fatalf("update: %+v %v", up, err)
	}
	if _, err := s.UpdateMarker(ctx, keyRidge, a.ID, MarkerPatch{Label: &lbl}); !errors.Is(err, ErrNotFound) {
		t.Errorf("update through another node's key: %v", err)
	}
	if err := s.DeleteMarker(ctx, keyRidge, a.ID); !errors.Is(err, ErrNotFound) {
		t.Errorf("delete through another node's key: %v", err)
	}
	if err := s.DeleteMarker(ctx, keyHilltop, a.ID); err != nil {
		t.Fatal(err)
	}
	if err := s.DeleteMarker(ctx, keyHilltop, a.ID); !errors.Is(err, ErrNotFound) {
		t.Errorf("second delete: %v", err)
	}
}

func TestMarkerValidation(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	at := time.Now()
	long := strings.Repeat("x", 81)
	cases := map[string]Marker{
		"bad kind":       {Kind: "weather", Label: "x"},
		"empty label":    {Kind: "note", Label: "  "},
		"long label":     {Kind: "note", Label: long},
		"long note":      {Kind: "note", Label: "x", Note: strings.Repeat("n", 1001)},
		"readings array": {Kind: "note", Label: "x", Readings: json.RawMessage(`[1]`)},
		"readings junk":  {Kind: "note", Label: "x", Readings: json.RawMessage(`{`)},
		"readings big":   {Kind: "note", Label: "x", Readings: json.RawMessage(`{"a":"` + strings.Repeat("y", 2100) + `"}`)},
	}
	for name, m := range cases {
		m.PublicKey, m.At = keyHilltop, at
		if _, err := s.CreateMarker(ctx, m); !errors.Is(err, ErrMarkerInvalid) {
			t.Errorf("%s: %v", name, err)
		}
	}
	m, err := s.CreateMarker(ctx, Marker{PublicKey: keyHilltop, At: at, Kind: "note", Label: " trimmed "})
	if err != nil || m.Label != "trimmed" {
		t.Errorf("label not trimmed: %+v %v", m, err)
	}
	bad := "weather"
	if _, err := s.UpdateMarker(ctx, keyHilltop, m.ID, MarkerPatch{Kind: &bad}); !errors.Is(err, ErrMarkerInvalid) {
		t.Errorf("update kind: %v", err)
	}
}
