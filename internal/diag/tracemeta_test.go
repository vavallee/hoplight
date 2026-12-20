// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package diag

import (
	"slices"
	"testing"

	"github.com/vavallee/hoplight/internal/store"
)

func TestMetaFor(t *testing.T) {
	cases := []struct {
		name          string
		target        string
		hops, via     []string
		route, wantTg string
		wantVia       []string
		bad           bool
	}{
		{name: "no target, no via is unknown", hops: []string{"aa"}, route: store.RouteUnknown},
		{name: "target without via is direct", target: "AABBCCDD", hops: []string{"aa", "bb", "aa"}, route: store.RouteDirect, wantTg: "aabbccdd"},
		{name: "via makes it remote", target: "aabbccdd", hops: []string{"11", "aa", "11"}, via: []string{"11"}, route: store.RouteRemote, wantTg: "aabbccdd", wantVia: []string{"11"}},
		{name: "via is a prefix of hops", target: "aa", hops: []string{"11", "aa"}, via: []string{"22"}, bad: true},
		{name: "via longer than hops", target: "aa", hops: []string{"aa"}, via: []string{"aa", "bb"}, bad: true},
		{name: "target must be hex", target: "zz", hops: []string{"aa"}, bad: true},
	}
	for _, c := range cases {
		m, err := MetaFor(c.target, c.hops, c.via)
		if c.bad {
			if err == nil {
				t.Errorf("%s: accepted", c.name)
			}
			continue
		}
		if err != nil {
			t.Errorf("%s: %v", c.name, err)
			continue
		}
		if m.Route != c.route || m.Target != c.wantTg || !slices.Equal(m.Via, c.wantVia) {
			t.Errorf("%s: got %+v", c.name, m)
		}
	}
}
