// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package api

import (
	"context"
	"encoding/json"
	"net/http"
	"strconv"
	"testing"
	"time"

	"github.com/vavallee/hoplight/internal/store"
)

const (
	rtRep     = "c0ffee01aa11bb22cc33dd44ee55ff66778899aabbccddeeff00112233445566" // repeater under test, Cedar Gap
	rtLow     = "a1a1000000000000000000000000000000000000000000000000000000000001" // relay 1, Low Pass
	rtTall    = "b2b2000000000000000000000000000000000000000000000000000000000002" // relay 2, Tall Pine
	rtTallToo = "b2ff000000000000000000000000000000000000000000000000000000000003" // another repeater whose hash starts with b2
	rtFar     = "d4d4000000000000000000000000000000000000000000000000000000000004" // a node beyond Cedar Gap
)

type routeEnv struct {
	e env
	v session
}

func newRouteEnv(t *testing.T) routeEnv {
	t.Helper()
	e := newEnv(t)
	ctx := context.Background()
	for _, c := range []store.ContactFromRadio{
		{PublicKey: rtRep, Name: "Cedar Gap RPT", Type: 2, OutPathLen: 2, OutPath: "a1b2"},
		{PublicKey: rtLow, Name: "Low Pass RPT", Type: 2, OutPathLen: -1},
		{PublicKey: rtTall, Name: "Tall Pine RPT", Type: 2, OutPathLen: -1},
		{PublicKey: rtFar, Name: "Dune Top RPT", Type: 2, OutPathLen: 3, OutPath: "a1b2c0"},
	} {
		if _, err := e.store.UpsertRadioContact(ctx, c); err != nil {
			t.Fatal(err)
		}
	}
	return routeEnv{e: e, v: e.login(t, "v", "viewer")}
}

func (r routeEnv) get(t *testing.T, path string, into any) {
	t.Helper()
	code, body := r.v.do(t, "GET", path, "", nil)
	if code != 200 {
		t.Fatalf("GET %s: %d %s", path, code, body)
	}
	if err := json.Unmarshal([]byte(body), into); err != nil {
		t.Fatalf("%v: %s", err, body)
	}
}

func TestRouteHistoryEndpoint(t *testing.T) {
	r := newRouteEnv(t)
	ctx := context.Background()
	t0 := time.Now().Add(-10 * 24 * time.Hour).Truncate(time.Hour)
	change := t0.Add(5 * 24 * time.Hour)
	h2, h3 := 2, 3
	if err := r.e.store.InsertHistory(ctx, store.HistoryBatch{Paths: []store.HistoryPath{
		{Key: rtRep, PathLen: 2, Path: "a1b2", FirstSeen: t0.UnixMilli(), LastSeen: change.UnixMilli(), HeardHops: &h2, HeardCount: 4},
		{Key: rtRep, PathLen: 3, Path: "a1b2c0", FirstSeen: change.UnixMilli(), LastSeen: time.Now().UnixMilli(), HeardHops: &h3, HeardCount: 6},
	}}); err != nil {
		t.Fatal(err)
	}
	var got struct {
		PublicKey string `json:"public_key"`
		Changes   int    `json:"changes"`
		Routes    []struct {
			FirstSeen  int64  `json:"first_seen"`
			LastSeen   int64  `json:"last_seen"`
			Until      *int64 `json:"until"`
			Route      string `json:"route"`
			Hops       int    `json:"hops"`
			HashSize   int    `json:"hash_size"`
			HeardHops  *int   `json:"heard_hops"`
			HeardCount int    `json:"heard_count"`
			Path       []struct {
				Hash string `json:"hash"`
				Key  string `json:"key"`
				Name string `json:"name"`
			} `json:"path"`
		} `json:"routes"`
	}
	r.get(t, "/api/v1/contacts/"+rtRep+"/route-history", &got)
	if got.PublicKey != rtRep || got.Changes != 1 || len(got.Routes) != 2 {
		t.Fatalf("%+v", got)
	}
	a, b := got.Routes[0], got.Routes[1]
	if a.Route != "remote" || a.Hops != 2 || a.HashSize != 1 || len(a.Path) != 2 || a.Path[0].Key != rtLow || a.Path[0].Name != "Low Pass RPT" || a.Path[1].Key != rtTall {
		t.Errorf("first route: %+v", a)
	}
	if a.Until == nil || *a.Until != change.UnixMilli() || b.Until != nil || b.Hops != 3 || b.HeardHops == nil || *b.HeardHops != 3 || b.HeardCount != 6 {
		t.Errorf("periods: %+v %+v", a, b)
	}
	// A range inside the second route sees one route and no change.
	from := strconv.FormatInt(change.Add(24*time.Hour).UnixMilli(), 10)
	var later struct {
		Changes int   `json:"changes"`
		Routes  []any `json:"routes"`
	}
	r.get(t, "/api/v1/contacts/"+rtRep+"/route-history?from="+from, &later)
	if later.Changes != 0 || len(later.Routes) != 1 {
		t.Errorf("later range: %+v", later)
	}
	// RFC 3339 bounds work too.
	r.get(t, "/api/v1/contacts/"+rtRep+"/route-history?from="+t0.Add(-time.Hour).UTC().Format(time.RFC3339)+"&to="+change.Add(-time.Hour).UTC().Format(time.RFC3339), &later)
	if later.Changes != 0 || len(later.Routes) != 1 {
		t.Errorf("early range: %+v", later)
	}
	if code, _ := r.v.do(t, "GET", "/api/v1/contacts/"+rtRep+"/route-history?from=yesterday", "", nil); code != 400 {
		t.Errorf("bad from: %d", code)
	}
	if code, _ := r.v.do(t, "GET", "/api/v1/contacts/"+rtRep[:60]+"/route-history", "", nil); code != 400 {
		t.Errorf("bad key: %d", code)
	}
}

func TestRouteSegmentsCoverEveryHopOfTheStoredRoute(t *testing.T) {
	r := newRouteEnv(t)
	ctx := context.Background()
	now := time.Now().UnixMilli()
	traces := []store.TraceRecord{
		// there and back through both relays: my radio, Low Pass, Tall Pine, Cedar Gap, and back
		{TS: now - 3000, HashSize: 1, Path: []string{"a1", "b2", "c0", "b2", "a1"}, OK: true, SNRs: []float64{9, 8, 7, 6, 5, 4}},
		// the same, newer, one value different
		{TS: now - 1000, HashSize: 1, Path: []string{"a1", "b2", "c0", "b2", "a1"}, OK: true, SNRs: []float64{9.5, 8, 7, 6, 5, 4}},
		// a failed trace says nothing about a hop
		{TS: now - 500, HashSize: 1, Path: []string{"a1", "b2", "c0", "b2", "a1"}},
		// a trace that only reaches the first relay covers only the first segment
		{TS: now - 2000, HashSize: 1, Path: []string{"a1", "a1"}, OK: true, SNRs: []float64{3, 2, 1}},
		// a trace that does not pass these relays covers nothing
		{TS: now - 2500, HashSize: 1, Path: []string{"77", "77"}, OK: true, SNRs: []float64{3, 2, 1}},
	}
	if err := r.e.store.InsertHistory(ctx, store.HistoryBatch{Traces: traces}); err != nil {
		t.Fatal(err)
	}
	type node struct {
		Role      string `json:"role"`
		Hash      string `json:"hash"`
		Key       string `json:"key"`
		Name      string `json:"name"`
		Ambiguous bool   `json:"ambiguous"`
	}
	var got struct {
		Route    string `json:"route"`
		Source   string `json:"source"`
		Nodes    []node `json:"nodes"`
		Segments []struct {
			Index   int  `json:"index"`
			From    node `json:"from"`
			To      node `json:"to"`
			Samples []struct {
				TS     int64    `json:"ts"`
				FwdSNR *float64 `json:"fwd_snr"`
				RevSNR *float64 `json:"rev_snr"`
				Source string   `json:"source"`
			} `json:"samples"`
		} `json:"segments"`
	}
	r.get(t, "/api/v1/contacts/"+rtRep+"/route-segments", &got)
	if got.Route != "remote" || got.Source != "out_path" || len(got.Nodes) != 4 || len(got.Segments) != 3 {
		t.Fatalf("%+v", got)
	}
	if got.Nodes[0].Role != "companion" || got.Nodes[1].Key != rtLow || got.Nodes[1].Name != "Low Pass RPT" || got.Nodes[2].Key != rtTall || got.Nodes[3].Role != "repeater" || got.Nodes[3].Key != rtRep {
		t.Errorf("nodes: %+v", got.Nodes)
	}
	s := got.Segments
	if s[0].From.Role != "companion" || s[0].To.Key != rtLow || s[1].From.Key != rtLow || s[1].To.Key != rtTall || s[2].From.Key != rtTall || s[2].To.Key != rtRep {
		t.Errorf("segment ends: %+v", s)
	}
	f := func(p *float64) float64 {
		if p == nil {
			return -999
		}
		return *p
	}
	// Segment 0: companion to Low Pass: forward 9 then 9.5, back 4; the short trace adds 3 forward and 2 back... in ts order.
	if len(s[0].Samples) != 3 {
		t.Fatalf("segment 0: %+v", s[0].Samples)
	}
	last := s[0].Samples[len(s[0].Samples)-1]
	if last.TS != now-1000 || f(last.FwdSNR) != 9.5 || f(last.RevSNR) != 4 || last.Source != "trace" {
		t.Errorf("segment 0 newest: %+v", last)
	}
	if len(s[1].Samples) != 2 || f(s[1].Samples[0].FwdSNR) != 8 || f(s[1].Samples[0].RevSNR) != 5 {
		t.Errorf("segment 1 (Low Pass to Tall Pine): %+v", s[1].Samples)
	}
	if len(s[2].Samples) != 2 || f(s[2].Samples[0].FwdSNR) != 7 || f(s[2].Samples[0].RevSNR) != 6 {
		t.Errorf("segment 2 (Tall Pine to Cedar Gap): %+v", s[2].Samples)
	}
}

func TestRouteSegmentsDirectAndUnknownRoutes(t *testing.T) {
	r := newRouteEnv(t)
	ctx := context.Background()
	if err := r.e.store.SetContactPath(ctx, rtRep, 0, ""); err != nil {
		t.Fatal(err)
	}
	tr := store.TraceRecord{TS: time.Now().UnixMilli(), HashSize: 1, Path: []string{"c0"}, OK: true, SNRs: []float64{12, 11.5}}
	if _, err := r.e.store.InsertTrace(ctx, &tr); err != nil {
		t.Fatal(err)
	}
	var got struct {
		Route    string `json:"route"`
		Segments []struct {
			Samples []struct {
				FwdSNR *float64 `json:"fwd_snr"`
				RevSNR *float64 `json:"rev_snr"`
			} `json:"samples"`
		} `json:"segments"`
	}
	r.get(t, "/api/v1/contacts/"+rtRep+"/route-segments", &got)
	if got.Route != "direct" || len(got.Segments) != 1 || len(got.Segments[0].Samples) != 1 || *got.Segments[0].Samples[0].FwdSNR != 12 || *got.Segments[0].Samples[0].RevSNR != 11.5 {
		t.Errorf("direct: %+v", got)
	}
	// No stored route and no trace through relays: nothing to draw.
	if err := r.e.store.SetContactPath(ctx, rtLow, -1, ""); err != nil {
		t.Fatal(err)
	}
	var unk struct {
		Route    string `json:"route"`
		Source   string `json:"source"`
		Nodes    []any  `json:"nodes"`
		Segments []any  `json:"segments"`
	}
	r.get(t, "/api/v1/contacts/"+rtLow+"/route-segments", &unk)
	if unk.Route != "unknown" || unk.Source != "none" || len(unk.Segments) != 0 || unk.Nodes == nil || unk.Segments == nil {
		t.Errorf("unknown: %+v", unk)
	}
}

func TestRouteSegmentsFallBackToTheRouteOfTheLatestTrace(t *testing.T) {
	r := newRouteEnv(t)
	ctx := context.Background()
	// Cedar Gap has no stored route; the newest trace to it went through Low Pass.
	if err := r.e.store.SetContactPath(ctx, rtRep, -1, ""); err != nil {
		t.Fatal(err)
	}
	tr := store.TraceRecord{TS: time.Now().UnixMilli(), HashSize: 1, Path: []string{"a1", "c0", "a1"}, OK: true, SNRs: []float64{9, 7, 6, 8}}
	if _, err := r.e.store.InsertTrace(ctx, &tr); err != nil {
		t.Fatal(err)
	}
	var got struct {
		Route    string `json:"route"`
		Source   string `json:"source"`
		Segments []struct {
			To struct {
				Key string `json:"key"`
			} `json:"to"`
			Samples []struct {
				FwdSNR *float64 `json:"fwd_snr"`
				RevSNR *float64 `json:"rev_snr"`
			} `json:"samples"`
		} `json:"segments"`
	}
	r.get(t, "/api/v1/contacts/"+rtRep+"/route-segments", &got)
	if got.Route != "remote" || got.Source != "trace" || len(got.Segments) != 2 || got.Segments[0].To.Key != rtLow || *got.Segments[1].Samples[0].FwdSNR != 7 || *got.Segments[1].Samples[0].RevSNR != 6 {
		t.Errorf("%+v", got)
	}
}

func TestReachedThroughListsNodesWhoseRoutePassesThisRepeater(t *testing.T) {
	r := newRouteEnv(t)
	ctx := context.Background()
	now := time.Now().UnixMilli()
	// Dune Top's stored route is Low Pass, Tall Pine, Cedar Gap (c0 is Cedar Gap's hash).
	// An advert from Dune Top arrived through Cedar Gap alone, three times, and one
	// from Cedar Gap itself came through Tall Pine.
	for i, p := range []string{"c0", "c0", "c0"} {
		if err := r.e.store.InsertAdvertObservation(ctx, store.AdvertObservation{PublicKey: rtFar, HeardAt: now - int64(i+1)*3600_000, AdvertTS: now/1000 - int64(i), RouteType: 1, PathLen: 1, Path: p, HashSize: 1}, nil, nil); err != nil {
			t.Fatal(err)
		}
	}
	if err := r.e.store.InsertAdvertObservation(ctx, store.AdvertObservation{PublicKey: rtRep, HeardAt: now - 1000, AdvertTS: now / 1000, RouteType: 1, PathLen: 1, Path: "b2", HashSize: 1}, nil, nil); err != nil {
		t.Fatal(err)
	}
	type via struct {
		Evidence  string `json:"evidence"`
		Position  int    `json:"position"`
		Of        int    `json:"of"`
		Count     int    `json:"count"`
		LastSeen  int64  `json:"last_seen"`
		Ambiguous bool   `json:"ambiguous"`
	}
	var got struct {
		PublicKey string `json:"public_key"`
		Nodes     []struct {
			Key       string `json:"key"`
			Name      string `json:"name"`
			LastSeen  int64  `json:"last_seen"`
			Count     int    `json:"count"`
			Ambiguous bool   `json:"ambiguous"`
			Via       []via  `json:"via"`
		} `json:"nodes"`
	}
	r.get(t, "/api/v1/contacts/"+rtRep+"/reached-through", &got)
	if got.PublicKey != rtRep || len(got.Nodes) != 1 {
		t.Fatalf("%+v", got)
	}
	n := got.Nodes[0]
	if n.Key != rtFar || n.Name != "Dune Top RPT" || n.Ambiguous || n.Count != 4 || n.LastSeen < now-3600_000 {
		t.Errorf("node: %+v", n)
	}
	if len(n.Via) != 2 {
		t.Fatalf("via: %+v", n.Via)
	}
	op, ad := n.Via[0], n.Via[1]
	if op.Evidence != "out_path" || op.Position != 3 || op.Of != 3 || op.Count != 1 || op.Ambiguous {
		t.Errorf("out path: %+v", op)
	}
	if ad.Evidence != "advert" || ad.Position != 1 || ad.Of != 1 || ad.Count != 3 {
		t.Errorf("advert: %+v", ad)
	}

	// Through Tall Pine: Cedar Gap's route and its advert; Dune Top's route too.
	r.get(t, "/api/v1/contacts/"+rtTall+"/reached-through", &got)
	keys := map[string]via{}
	for _, nd := range got.Nodes {
		keys[nd.Key] = nd.Via[0]
	}
	if len(keys) != 2 || keys[rtRep].Evidence != "out_path" || keys[rtRep].Position != 2 || keys[rtRep].Of != 2 || keys[rtFar].Position != 2 || keys[rtFar].Of != 3 {
		t.Errorf("through Tall Pine: %+v", got.Nodes)
	}

	// Another repeater whose hash also starts with b2: the hop no longer says which.
	if _, err := r.e.store.UpsertRadioContact(ctx, store.ContactFromRadio{PublicKey: rtTallToo, Name: "Pine Ridge RPT", Type: 2, OutPathLen: -1}); err != nil {
		t.Fatal(err)
	}
	r.get(t, "/api/v1/contacts/"+rtTall+"/reached-through", &got)
	for _, nd := range got.Nodes {
		if !nd.Ambiguous || !nd.Via[0].Ambiguous {
			t.Errorf("hash b2 now fits two repeaters, but %s is not marked ambiguous: %+v", nd.Name, nd)
		}
	}
	// It is also a candidate for the same hop: Pine Ridge is reached through it only possibly.
	r.get(t, "/api/v1/contacts/"+rtTallToo+"/reached-through", &got)
	if len(got.Nodes) != 2 {
		t.Errorf("through the look-alike: %+v", got.Nodes)
	}
	for _, nd := range got.Nodes {
		if !nd.Ambiguous {
			t.Errorf("%s through the look-alike should be marked ambiguous", nd.Name)
		}
	}
}

func TestRouteEndpointsNeedOnlyRead(t *testing.T) {
	r := newRouteEnv(t)
	anon := session{c: &http.Client{}, base: r.v.base}
	for _, p := range []string{"route-history", "route-segments", "reached-through"} {
		if code, body := r.v.do(t, "GET", "/api/v1/contacts/"+rtRep+"/"+p, "", nil); code != 200 {
			t.Errorf("viewer GET %s: %d %s", p, code, body)
		}
		if code, _ := anon.do(t, "GET", "/api/v1/contacts/"+rtRep+"/"+p, "", nil); code != 401 {
			t.Errorf("anonymous GET %s: %d", p, code)
		}
		if code, _ := r.v.do(t, "GET", "/api/v1/contacts/"+rtRep[:62]+"zz/"+p, "", nil); code != 400 {
			t.Errorf("bad key on %s: %d", p, code)
		}
	}
}
