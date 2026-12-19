// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package hops

import (
	"testing"

	"github.com/vavallee/hoplight/internal/store"
)

func relay(key string, lat, lon float64, seen int64) store.Contact {
	c := store.Contact{PublicKey: key, Name: key, Type: typeRepeater, LastSeen: seen}
	if lat != 0 || lon != 0 {
		c.Lat, c.Lon = &lat, &lon
	}
	return c
}

const testMaxHopKM = 200

func TestPath(t *testing.T) {
	self := Self{Key: "ee00", Lat: 44.65, Lon: -63.57}
	near, far := relay("aa11", 44.66, -63.58, 1), relay("aa22", 45.9, -66.6, 2)

	t.Run("unknown and unique", func(t *testing.T) {
		r := New([]store.Contact{near, {PublicKey: "cc44", Type: 1}}, self, testMaxHopKM)
		got := r.Path([]string{"FF", "cc", "aa"}, "")
		if got[0].By != ByUnknown || got[1].By != ByUnknown || got[2].Key != "aa11" || got[2].By != ByUnique {
			t.Fatalf("%+v", got)
		}
	})
	t.Run("distance beats recency", func(t *testing.T) {
		got := New([]store.Contact{near, far}, self, testMaxHopKM).Path([]string{"aa"}, "")
		if got[0].Key != "aa11" || got[0].By != ByDistance || len(got[0].Candidates) != 2 {
			t.Fatalf("%+v", got)
		}
	})
	t.Run("link evidence beats distance", func(t *testing.T) {
		r := New([]store.Contact{near, far}, self, testMaxHopKM)
		r.AddLink("aa22", "ee00")
		if got := r.Path([]string{"aa"}, ""); got[0].Key != "aa22" || got[0].By != ByLink {
			t.Fatalf("%+v", got)
		}
	})
	t.Run("an unplaced candidate leaves recency", func(t *testing.T) {
		r := New([]store.Contact{near, relay("aa33", 0, 0, 5)}, self, testMaxHopKM)
		if got := r.Path([]string{"aa"}, ""); got[0].Key != "aa33" || got[0].By != ByRecent {
			t.Fatalf("%+v", got)
		}
	})
}

func TestPathHonoursTheHopLimit(t *testing.T) {
	self := Self{Key: "ee00", Lat: 44.65, Lon: -63.57}
	far, farther := relay("aa22", 45.9, -66.6, 2), relay("aa33", 48, -63.57, 3) // about 270 and 370 km away
	contacts := []store.Contact{far, farther}

	if got := New(contacts, self, 200).Path([]string{"aa"}, ""); got[0].Key != "aa33" || got[0].By != ByRecent {
		t.Errorf("limit 200: %+v", got)
	}
	if got := New(contacts, self, 300).Path([]string{"aa"}, ""); got[0].Key != "aa22" || got[0].By != ByDistance {
		t.Errorf("limit 300: %+v", got)
	}
}

func TestSplitPath(t *testing.T) {
	for _, c := range []struct {
		path string
		n    int
		want int
	}{{"aa,bb", 2, 2}, {"aabbccdd", 2, 2}, {"aabbcc", -1, 3}, {"", 0, 0}} {
		if got := store.SplitPath(c.path, c.n); len(got) != c.want {
			t.Errorf("%q/%d: %v", c.path, c.n, got)
		}
	}
}
