// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package diag

import (
	"testing"
	"time"

	"github.com/vavallee/hoplight/internal/hops"
	"github.com/vavallee/hoplight/internal/store"
)

var reachNow = time.Unix(1_800_000_000, 0)

func ago(d time.Duration) int64 { return reachNow.Add(-d).UnixMilli() }

func TestClassifyReachability(t *testing.T) {
	poll := 15 * time.Minute // window 30 min
	cases := []struct {
		name          string
		expected      time.Duration
		reply, heard  int64
		wantState     string
		wantSince     *int64
		wantWindowSec int64
	}{
		{"answering, polled", poll, ago(10 * time.Minute), ago(10 * time.Minute), StateAnswering, nil, 1800},
		{"answering at the window edge", poll, ago(30 * time.Minute), ago(time.Minute), StateAnswering, nil, 1800},
		{"answering, not polled, within an hour", 0, ago(50 * time.Minute), ago(50 * time.Minute), StateAnswering, nil, 3600},
		{"heard but reply is outside the window", poll, ago(45 * time.Minute), ago(5 * time.Minute), StateHeardNotAnswering, ptr(ago(45*time.Minute) + 1_800_000), 1800},
		{"not polled: reply 2h old, advert 10 min ago", 0, ago(2 * time.Hour), ago(10 * time.Minute), StateHeardNotAnswering, ptr(ago(2*time.Hour) + 3_600_000), 3600},
		{"silent: nothing inside the window", poll, ago(3 * time.Hour), ago(2 * time.Hour), StateSilent, ptr(ago(2*time.Hour) + 1_800_000), 1800},
		{"silent with a reply and no heard time", poll, ago(3 * time.Hour), 0, StateSilent, ptr(ago(3*time.Hour) + 1_800_000), 1800},
		{"never replied, heard recently", poll, 0, ago(time.Minute), StateNeverReplied, nil, 1800},
		{"never replied, never heard", 0, 0, 0, StateNeverReplied, nil, 3600},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			state, since, window := ClassifyReachability(reachNow, c.expected, c.reply, c.heard)
			if state != c.wantState {
				t.Errorf("state %q, want %q", state, c.wantState)
			}
			if (since == nil) != (c.wantSince == nil) || (since != nil && *since != *c.wantSince) {
				t.Errorf("since %v, want %v", deref(since), deref(c.wantSince))
			}
			if int64(window/time.Second) != c.wantWindowSec {
				t.Errorf("window %v, want %ds", window, c.wantWindowSec)
			}
		})
	}
}

func ptr(v int64) *int64 { return &v }
func deref(p *int64) any {
	if p == nil {
		return nil
	}
	return *p
}

func TestBuildReachabilityRoute(t *testing.T) {
	key := "c0ffee01aa11bb22cc33dd44ee55ff66778899aabbccddeeff00112233445566"
	zero, two, five := 0, 2, 5
	base := ReachabilityInput{
		Now: reachNow,
		Contact: store.Contact{PublicKey: key, Type: 2, Favorite: true, OutPathLen: -1, LastSeen: reachNow.Unix() - 60,
			HasAdminSecret: true},
	}
	t.Run("unknown route", func(t *testing.T) {
		r := BuildReachability(base)
		if r.Route != RouteUnknown || r.Hops != nil || r.RouteSource != "" || r.PathDisagrees || len(r.Path) != 0 {
			t.Errorf("%+v", r)
		}
		if !r.HasSavedPassword {
			t.Error("has_saved_password lost")
		}
	})
	t.Run("direct from last_hops", func(t *testing.T) {
		in := base
		in.Contact.LastHops = &zero
		r := BuildReachability(in)
		if r.Route != RouteDirect || *r.Hops != 0 || r.RouteSource != "last_hops" {
			t.Errorf("%+v", r)
		}
	})
	t.Run("remote from a stored two-hop out path, hash size 1", func(t *testing.T) {
		in := base
		in.Contact.OutPathLen, in.Contact.OutPath = 2, "a1b2"
		in.Contact.LastHops = &two
		r := BuildReachability(in)
		if r.Route != RouteRemote || *r.Hops != 2 || r.RouteSource != "out_path" || r.PathDisagrees {
			t.Errorf("%+v", r)
		}
		if len(r.Path) != 2 || r.Path[0].Hash != "a1" || r.Path[1].Hash != "b2" || r.HashSize != 1 {
			t.Errorf("path %+v", r.Path)
		}
		if r.OutPathLen != 2 || r.OutPath != "a1b2" {
			t.Errorf("raw %d %q", r.OutPathLen, r.OutPath)
		}
	})
	t.Run("hash size 2 is read from the top bits", func(t *testing.T) {
		in := base
		in.Contact.OutPathLen, in.Contact.OutPath = 0x40|2, "a1b2c3d4"
		r := BuildReachability(in)
		if r.HashSize != 2 || len(r.Path) != 2 || r.Path[1].Hash != "c3d4" {
			t.Errorf("%+v", r)
		}
	})
	t.Run("stored out path and last_hops disagree", func(t *testing.T) {
		in := base
		in.Contact.OutPathLen, in.Contact.OutPath = 2, "a1b2"
		in.Contact.LastHops = &five
		r := BuildReachability(in)
		if !r.PathDisagrees || *r.Hops != 2 {
			t.Errorf("%+v", r)
		}
	})
	t.Run("out path of zero hops is direct", func(t *testing.T) {
		in := base
		in.Contact.OutPathLen = 0
		r := BuildReachability(in)
		if r.Route != RouteDirect || *r.Hops != 0 || r.RouteSource != "out_path" {
			t.Errorf("%+v", r)
		}
	})
	t.Run("relay names come from the resolver, nearest this radio first", func(t *testing.T) {
		pine := store.Contact{PublicKey: "a1" + key[2:], Name: "Pine Hill RPT", Type: 2}
		ridge := store.Contact{PublicKey: "b2" + key[2:], Name: "Ridge RPT", Type: 2}
		in := base
		in.Resolver = hops.New([]store.Contact{pine, ridge}, hops.Self{}, 200)
		in.Contact.OutPathLen, in.Contact.OutPath = 2, "a1b2"
		r := BuildReachability(in)
		if r.Path[0].Name != "Pine Hill RPT" || r.Path[1].Name != "Ridge RPT" {
			t.Errorf("%+v", r.Path)
		}
	})
	t.Run("clock and polling", func(t *testing.T) {
		in := base
		in.Poll = 15 * time.Minute
		in.Clock = &Clock{SkewSecs: -90, Status: ClockOK}
		r := BuildReachability(in)
		if r.ExpectedIntervalSecs == nil || *r.ExpectedIntervalSecs != 900 || r.ClockSkewSecs == nil || *r.ClockSkewSecs != -90 || r.ClockStatus != ClockOK {
			t.Errorf("%+v", r)
		}
		in.Contact.Favorite = false // only favourites are polled
		if r := BuildReachability(in); r.ExpectedIntervalSecs != nil || r.ReplyWindowSecs != 3600 {
			t.Errorf("unpolled %+v", r)
		}
		in.Contact.Favorite, in.Contact.Type = true, 1 // companions are not polled
		if r := BuildReachability(in); r.ExpectedIntervalSecs != nil {
			t.Errorf("chat node polled %+v", r)
		}
	})
}

func TestBuildReachabilityTimes(t *testing.T) {
	in := ReachabilityInput{
		Now:      reachNow,
		Contact:  store.Contact{PublicKey: "ab", Type: 2, Favorite: true, OutPathLen: -1, LastSeen: reachNow.Unix() - 300},
		Poll:     15 * time.Minute,
		Replies:  map[string]int64{"status": ago(20 * time.Minute), "telemetry": ago(19 * time.Minute), "neighbours": ago(2 * time.Hour)},
		AdvertAt: ago(4 * time.Minute),
	}
	r := BuildReachability(in)
	if r.State != StateAnswering || *r.LastReplyAt != ago(19*time.Minute) || r.LastReplyKind != "telemetry" {
		t.Errorf("reply %+v", r)
	}
	if *r.LastHeardAt != ago(4*time.Minute) || *r.LastAdvertAt != ago(4*time.Minute) {
		t.Errorf("heard %v advert %v", *r.LastHeardAt, *r.LastAdvertAt)
	}
	in.Replies, in.AdvertAt, in.Contact.LastSeen = nil, 0, 0
	r = BuildReachability(in)
	if r.State != StateNeverReplied || r.LastReplyAt != nil || r.LastHeardAt != nil || r.LastAdvertAt != nil || r.LastReplyKind != "" {
		t.Errorf("empty %+v", r)
	}
}
