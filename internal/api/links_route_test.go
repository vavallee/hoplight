// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/vavallee/hoplight/internal/secretbox"
	"github.com/vavallee/hoplight/internal/store"
)

const (
	routeRep   = "c0ffee01aa11bb22cc33dd44ee55ff66778899aabbccddeeff00112233445566" // repeater under test
	routeRelay = "a1a1a1a1000000000000000000000000000000000000000000000000000000aa" // a known relay
)

func routeStore(t *testing.T) *store.Store {
	t.Helper()
	box, err := secretbox.New(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(context.Background(), filepath.Join(t.TempDir(), "t.db"), box)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	if _, err := st.UpsertRadioContact(context.Background(), store.ContactFromRadio{PublicKey: routeRelay, Name: "Pine Hill RPT", Type: 2}); err != nil {
		t.Fatal(err)
	}
	return st
}

// describe renders a sample compactly: route[via] from>to peer tx/rx ok.
func describe(l LinkSample) string {
	f := func(p *float64) string {
		if p == nil {
			return "-"
		}
		return fmt.Sprint(*p)
	}
	peer := l.Peer
	if peer == routeRelay {
		peer = "RELAY"
	}
	if peer == "" {
		peer = "companion"
	}
	via := make([]string, len(l.Via))
	for i, v := range l.Via {
		via[i] = strings.ReplaceAll(v, routeRelay, "RELAY")
	}
	end := func(e string) string {
		switch e {
		case routeRep:
			return "R"
		case routeRelay:
			return "RELAY"
		}
		return e
	}
	return fmt.Sprintf("%s %s[%s] %s>%s peer=%s tx=%s rx=%s ok=%v", l.Source, l.Route, strings.Join(via, ","), end(l.From), end(l.To), peer, f(l.TX), f(l.RX), l.OK)
}

func TestRepeaterLinksRouteShapes(t *testing.T) {
	cases := []struct {
		name string
		tr   store.TraceRecord
		want []string // nil: no samples
	}{
		{"direct [R]", store.TraceRecord{HashSize: 4, Path: []string{"c0ffee01"}, OK: true, SNRs: []float64{12, 11.5}},
			[]string{"trace direct[] companion>R peer=companion tx=11.5 rx=12 ok=true"}},
		{"direct [R,X,R]", store.TraceRecord{HashSize: 4, Path: []string{"c0ffee01", "b0b0cafe", "c0ffee01"}, OK: true, SNRs: []float64{12, 10.2, -1.8, 11}},
			[]string{"trace direct[] R>b0b0cafe peer=b0b0cafe tx=10.2 rx=-1.8 ok=true"}},
		{"failed direct [R]", store.TraceRecord{HashSize: 4, Path: []string{"c0ffee01"}},
			[]string{"trace direct[] companion>R peer=companion tx=- rx=- ok=false"}},
		{"failed [R,X,R]", store.TraceRecord{HashSize: 4, Path: []string{"c0ffee01", "deadbeef", "c0ffee01"}},
			[]string{"trace direct[] R>deadbeef peer=deadbeef tx=- rx=- ok=false"}},
		{"one relay, there and back [A,R,A]", store.TraceRecord{HashSize: 4, Path: []string{"a1a1a1a1", "c0ffee01", "a1a1a1a1"}, OK: true, SNRs: []float64{9, 7, 6, 8}},
			[]string{"trace remote[RELAY] RELAY>R peer=RELAY tx=6 rx=7 ok=true"}},
		{"one relay, one way [A,R]", store.TraceRecord{HashSize: 4, Path: []string{"a1a1a1a1", "c0ffee01"}, OK: true, SNRs: []float64{9, 7, 5}},
			[]string{"trace remote[RELAY] RELAY>R peer=RELAY tx=- rx=7 ok=true", "trace remote[RELAY] R>companion peer=companion tx=5 rx=- ok=true"}},
		{"two relays [A,B,R,B,A]", store.TraceRecord{HashSize: 1, Path: []string{"a1", "b2", "c0", "b2", "a1"}, OK: true, SNRs: []float64{9, 8, 7, 6, 5, 4}},
			[]string{"trace remote[RELAY,b2] b2>R peer=b2 tx=6 rx=7 ok=true"}},
		{"relay plus neighbour [A,R,X,R,A]", store.TraceRecord{HashSize: 2, Path: []string{"a1a1", "c0ff", "b0b0", "c0ff", "a1a1"}, OK: true, SNRs: []float64{9, 7, 3, -4, 6, 8}},
			[]string{"trace remote[RELAY] RELAY>R peer=RELAY tx=6 rx=7 ok=true", "trace remote[RELAY] R>b0b0 peer=b0b0 tx=3 rx=-4 ok=true"}},
		{"failed through a relay", store.TraceRecord{HashSize: 4, Path: []string{"a1a1a1a1", "c0ffee01", "a1a1a1a1"}},
			[]string{"trace remote[RELAY] RELAY>R peer=RELAY tx=- rx=- ok=false"}},
		{"two-byte hashes", store.TraceRecord{HashSize: 2, Path: []string{"a1a1", "c0ff", "a1a1"}, OK: true, SNRs: []float64{1, 2, 3, 4}},
			[]string{"trace remote[RELAY] RELAY>R peer=RELAY tx=3 rx=2 ok=true"}},
		{"R not on the path", store.TraceRecord{HashSize: 4, Path: []string{"a1a1a1a1", "b0b0cafe", "a1a1a1a1"}, OK: true, SNRs: []float64{1, 2, 3, 4}}, nil},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			ctx := context.Background()
			st := routeStore(t)
			c.tr.TS = time.Now().UnixMilli()
			if _, err := st.InsertTrace(ctx, &c.tr); err != nil {
				t.Fatal(err)
			}
			got, err := repeaterLinks(ctx, st, routeRep, time.Now().Add(-time.Hour).UnixMilli())
			if err != nil {
				t.Fatal(err)
			}
			var have []string
			for _, l := range got {
				have = append(have, describe(l))
			}
			if !slices.Equal(have, c.want) {
				t.Errorf("got\n  %s\nwant\n  %s", strings.Join(have, "\n  "), strings.Join(c.want, "\n  "))
			}
		})
	}
}

// The relay's own page reads the same trace as a direct R-to-neighbour
// measurement (the shape [R,X,R] it always recognised).
func TestRepeaterLinksRelayPerspective(t *testing.T) {
	ctx := context.Background()
	st := routeStore(t)
	tr := store.TraceRecord{TS: time.Now().UnixMilli(), HashSize: 4, Path: []string{"a1a1a1a1", "c0ffee01", "a1a1a1a1"}, OK: true, SNRs: []float64{9, 7, 6, 8}}
	if _, err := st.InsertTrace(ctx, &tr); err != nil {
		t.Fatal(err)
	}
	got, err := repeaterLinks(ctx, st, routeRelay, time.Now().Add(-time.Hour).UnixMilli())
	if err != nil {
		t.Fatal(err)
	}
	var have []string
	for _, l := range got {
		have = append(have, describe(l))
	}
	want := []string{"trace direct[] RELAY>c0ffee01 peer=c0ffee01 tx=7 rx=6 ok=true"}
	if !slices.Equal(have, want) {
		t.Errorf("relay page: %v", have)
	}
}

// Samples that existed before route data keep their peer, source, ok and
// signal values; the new fields only add to them.
func TestRepeaterLinksOldShapesUnchanged(t *testing.T) {
	ctx := context.Background()
	st := routeStore(t)
	now := time.Now().UnixMilli()
	for _, tr := range []store.TraceRecord{
		{TS: now, HashSize: 4, Path: []string{"c0ffee01"}, OK: true, SNRs: []float64{12, 11.5}},
		{TS: now, HashSize: 4, Path: []string{"c0ffee01", "b0b0cafe", "c0ffee01"}, OK: true, SNRs: []float64{12, 10.2, -1.8, 11}},
		{TS: now, HashSize: 1, Path: []string{"c0", "b0", "c0"}, OK: true, SNRs: []float64{12, 9, -2, 11}},
	} {
		if _, err := st.InsertTrace(ctx, &tr); err != nil {
			t.Fatal(err)
		}
	}
	got, err := repeaterLinks(ctx, st, routeRep, now-3600_000)
	if err != nil {
		t.Fatal(err)
	}
	type old struct {
		Peer, Source string
		OK           bool
		TX, RX       float64
	}
	var have []old
	for _, l := range got {
		have = append(have, old{l.Peer, l.Source, l.OK, *l.TX, *l.RX})
		if l.Route != "direct" || len(l.Via) != 0 {
			t.Errorf("old shape %+v not marked direct without relays", l)
		}
	}
	want := []old{{"", "trace", true, 11.5, 12}, {"b0b0cafe", "trace", true, 10.2, -1.8}, {"b0", "trace", true, 9, -2}}
	if !slices.Equal(have, want) {
		t.Errorf("got %+v want %+v", have, want)
	}
}

func TestRepeaterLinksNeighbourRoute(t *testing.T) {
	ctx := context.Background()
	st := routeStore(t)
	snr, ago := 5.5, int64(120)
	if err := st.ReplaceNeighbors(ctx, routeRep, []store.Neighbor{{Neighbor: "a1a1a1a1", SNR: &snr, HeardSecsAgo: &ago}}); err != nil {
		t.Fatal(err)
	}
	got, err := repeaterLinks(ctx, st, routeRep, time.Now().Add(-time.Hour).UnixMilli())
	if err != nil || len(got) != 1 {
		t.Fatalf("%v %v", got, err)
	}
	if l := got[0]; l.Source != "neighbours" || l.Route != "direct" || len(l.Via) != 0 || l.From != routeRelay || l.To != routeRep || l.Peer != routeRelay {
		t.Errorf("neighbour sample %+v", l)
	}
}

// The endpoint a web client reads carries the new fields, including an empty
// via list (never null) for direct samples.
func withKeyParam(r *http.Request, key string) *http.Request {
	rc := chi.NewRouteContext()
	rc.URLParams.Add("key", key)
	return r.WithContext(context.WithValue(r.Context(), chi.RouteCtxKey, rc))
}

func TestContactLinksEndpointRouteFields(t *testing.T) {
	ctx := context.Background()
	st := routeStore(t)
	now := time.Now().UnixMilli()
	for _, tr := range []store.TraceRecord{
		{TS: now, HashSize: 4, Path: []string{"c0ffee01"}, OK: true, SNRs: []float64{12, 11.5}},
		{TS: now, HashSize: 4, Path: []string{"a1a1a1a1", "c0ffee01", "a1a1a1a1"}, OK: true, SNRs: []float64{9, 7, 6, 8}},
	} {
		if _, err := st.InsertTrace(ctx, &tr); err != nil {
			t.Fatal(err)
		}
	}
	s := &Server{store: st}
	req := httptest.NewRequest(http.MethodGet, "/contacts/"+routeRep+"/links", nil)
	req = withKeyParam(req, routeRep)
	rec := httptest.NewRecorder()
	s.contactLinks(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
	var raw []map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &raw); err != nil || len(raw) != 2 {
		t.Fatalf("%v %s", err, rec.Body)
	}
	if raw[0]["route"] != "direct" || raw[0]["via"] == nil || raw[0]["from"] != "companion" || raw[0]["to"] != routeRep {
		t.Errorf("direct sample json %v", raw[0])
	}
	via, _ := raw[1]["via"].([]any)
	if raw[1]["route"] != "remote" || len(via) != 1 || via[0] != routeRelay {
		t.Errorf("remote sample json %v", raw[1])
	}
}
