// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package mcpserver

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

const (
	keyA    = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
	keyB    = "0123456789ff00000000000000000000000000000000000000000000000000ff"
	testTok = "hl_testtoken"
)

type recorded struct {
	Method string
	Path   string
	Query  url.Values
	Body   string
	Auth   string
}

type route struct {
	status int
	body   string
}

// fakeAPI stands in for HopLight's REST API.
type fakeAPI struct {
	mu     sync.Mutex
	routes map[string]route
	reqs   []recorded
}

func newFakeAPI(t *testing.T) (*fakeAPI, *httptest.Server) {
	f := &fakeAPI{routes: map[string]route{}}
	srv := httptest.NewServer(http.HandlerFunc(f.serve))
	t.Cleanup(srv.Close)
	return f, srv
}

func (f *fakeAPI) on(methodPath string, status int, body string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.routes[methodPath] = route{status, body}
}

func (f *fakeAPI) serve(w http.ResponseWriter, r *http.Request) {
	b, _ := io.ReadAll(r.Body)
	f.mu.Lock()
	f.reqs = append(f.reqs, recorded{r.Method, r.URL.Path, r.URL.Query(), string(b), r.Header.Get("Authorization")})
	rt, ok := f.routes[r.Method+" "+r.URL.Path]
	f.mu.Unlock()
	if !ok {
		rt = route{http.StatusNotFound, `{"error":"no such endpoint"}`}
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(rt.status)
	_, _ = io.WriteString(w, rt.body)
}

func (f *fakeAPI) requests() []recorded {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]recorded(nil), f.reqs...)
}

func (f *fakeAPI) last(t *testing.T) recorded {
	t.Helper()
	rs := f.requests()
	if len(rs) == 0 {
		t.Fatal("no request reached the API")
	}
	return rs[len(rs)-1]
}

func (f *fakeAPI) count(method string) int {
	n := 0
	for _, r := range f.requests() {
		if r.Method == method {
			n++
		}
	}
	return n
}

func connect(t *testing.T, srv *httptest.Server, clk *fakeClock) *mcp.ClientSession {
	t.Helper()
	s, err := New(Config{BaseURL: srv.URL, Token: testTok, HTTPClient: srv.Client(), Now: clk.now})
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	st, ct := mcp.NewInMemoryTransports()
	ss, err := s.Connect(ctx, st, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ss.Close() })
	cs, err := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "0"}, nil).Connect(ctx, ct, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = cs.Close() })
	return cs
}

func setup(t *testing.T) (*fakeAPI, *mcp.ClientSession, *fakeClock) {
	f, srv := newFakeAPI(t)
	clk := newFakeClock()
	return f, connect(t, srv, clk), clk
}

// call runs a tool and returns its text and whether it is a tool error.
func call(t *testing.T, cs *mcp.ClientSession, name string, args map[string]any) (string, bool) {
	t.Helper()
	res, err := cs.CallTool(context.Background(), &mcp.CallToolParams{Name: name, Arguments: args})
	if err != nil {
		t.Fatalf("%s: %v", name, err)
	}
	var sb strings.Builder
	for _, c := range res.Content {
		if tc, ok := c.(*mcp.TextContent); ok {
			sb.WriteString(tc.Text)
		}
	}
	return sb.String(), res.IsError
}

func mustCall(t *testing.T, cs *mcp.ClientSession, name string, args map[string]any) string {
	t.Helper()
	out, isErr := call(t, cs, name, args)
	if isErr {
		t.Fatalf("%s returned an error: %s", name, out)
	}
	return out
}

func decodeOut(t *testing.T, s string, v any) {
	t.Helper()
	if err := json.Unmarshal([]byte(s), v); err != nil {
		t.Fatalf("output is not JSON: %v\n%s", err, s)
	}
}

func ms(t time.Time) string { return fmt.Sprint(t.UnixMilli()) }

// --- registration ----------------------------------------------------------

func TestToolAnnotations(t *testing.T) {
	_, cs, _ := setup(t)
	res, err := cs.ListTools(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	destructive := map[string]bool{"trace_path": false, "repeater_cli": true, "repeater_clock_sync": false, "start_link_test": false}
	read := map[string]bool{"radio_status": true, "list_contacts": true, "repeater_status": true, "repeater_history": true,
		"recent_packets": true, "list_diag_runs": true, "get_diag_run": true, "repeater_neighbours": true}
	seen := 0
	for _, tool := range res.Tools {
		a := tool.Annotations
		if a == nil {
			t.Errorf("%s has no annotations", tool.Name)
			continue
		}
		if read[tool.Name] {
			seen++
			if !a.ReadOnlyHint {
				t.Errorf("%s is not marked read-only", tool.Name)
			}
			continue
		}
		want, ok := destructive[tool.Name]
		if !ok {
			t.Errorf("unexpected tool %s", tool.Name)
			continue
		}
		seen++
		if a.ReadOnlyHint || a.DestructiveHint == nil || *a.DestructiveHint != want {
			t.Errorf("%s annotations = %+v", tool.Name, a)
		}
	}
	if seen != len(read)+len(destructive) {
		t.Errorf("saw %d of %d tools", seen, len(read)+len(destructive))
	}
}

func TestNewRequiresURLAndToken(t *testing.T) {
	if _, err := New(Config{Token: testTok}); err == nil {
		t.Error("missing URL accepted")
	}
	if _, err := New(Config{BaseURL: "https://hoplight.example.com"}); err == nil {
		t.Error("missing token accepted")
	}
	if _, err := New(Config{BaseURL: "ftp://hoplight.example.com", Token: testTok}); err == nil {
		t.Error("non-HTTP URL accepted")
	}
}

func TestBaseURLWithAPIPrefix(t *testing.T) {
	f, srv := newFakeAPI(t)
	f.on("GET /api/v1/radio", 200, `{"state":{"state":"connected"}}`)
	s, err := New(Config{BaseURL: srv.URL + "/api/v1/", Token: testTok, HTTPClient: srv.Client()})
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	st, ct := mcp.NewInMemoryTransports()
	if _, err := s.Connect(ctx, st, nil); err != nil {
		t.Fatal(err)
	}
	cs, err := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "0"}, nil).Connect(ctx, ct, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = cs.Close() }()
	mustCall(t, cs, "radio_status", nil)
	if p := f.last(t).Path; p != "/api/v1/radio" {
		t.Errorf("path = %s", p)
	}
}

// --- read tools --------------------------------------------------------------

func TestRadioStatus(t *testing.T) {
	f, cs, _ := setup(t)
	f.on("GET /api/v1/radio", 200, `{"state":{"state":"connected","self":{"name":"base"}},"stats":{"noise_floor":-112},"decode_limit_db":-7.5,"decode_limits":{"5":-2.5,"12":-20}}`)
	out := mustCall(t, cs, "radio_status", nil)
	req := f.last(t)
	if req.Method != "GET" || req.Path != "/api/v1/radio" {
		t.Errorf("request = %s %s", req.Method, req.Path)
	}
	if req.Auth != "Bearer "+testTok {
		t.Errorf("auth header = %q", req.Auth)
	}
	var got map[string]any
	decodeOut(t, out, &got)
	if _, ok := got["decode_limits"]; ok {
		t.Error("decode_limits table not dropped")
	}
	if got["decode_limit_db"] != -7.5 || got["stats"] == nil || got["state"] == nil {
		t.Errorf("radio_status = %s", out)
	}
}

const contactsJSON = `[
 {"public_key":"` + keyA + `","name":"Hill","type":2,"type_name":"repeater","last_seen":1780311600,"lat":1.5,"lon":2.5,"has_saved_password":true},
 {"public_key":"` + keyB + `","name":"Valley","type":2,"type_name":"repeater","last_seen":0}
]`

func TestListContacts(t *testing.T) {
	f, cs, _ := setup(t)
	f.on("GET /api/v1/contacts", 200, contactsJSON)
	out := mustCall(t, cs, "list_contacts", map[string]any{"type": "repeater", "name": "hil", "limit": 2})
	q := f.last(t).Query
	if q.Get("type") != "2" || q.Get("q") != "hil" || q.Get("limit") != "2" {
		t.Errorf("query = %v", q)
	}
	var got []map[string]any
	decodeOut(t, out, &got)
	if len(got) != 2 {
		t.Fatalf("got %d contacts", len(got))
	}
	want := map[string]any{"key": keyA[:12], "name": "Hill", "type": "repeater", "last_heard": "2026-06-01T11:00:00Z"}
	for k, v := range want {
		if got[0][k] != v {
			t.Errorf("%s = %v, want %v", k, got[0][k], v)
		}
	}
	if len(got[0]) != len(want) {
		t.Errorf("extra fields in %v", got[0])
	}
	if _, ok := got[1]["last_heard"]; ok {
		t.Error("never-heard contact has last_heard")
	}
}

func TestListContactsDefaultAndMaxLimit(t *testing.T) {
	f, cs, _ := setup(t)
	f.on("GET /api/v1/contacts", 200, `[]`)
	mustCall(t, cs, "list_contacts", nil)
	if q := f.last(t).Query; q.Get("limit") != "50" || q.Has("type") || q.Has("q") {
		t.Errorf("default query = %v", q)
	}
	mustCall(t, cs, "list_contacts", map[string]any{"limit": 100000})
	if l := f.last(t).Query.Get("limit"); l != "500" {
		t.Errorf("limit = %s, want 500", l)
	}
}

func TestListContactsRejectsUnknownType(t *testing.T) {
	_, cs, _ := setup(t)
	if out, isErr := call(t, cs, "list_contacts", map[string]any{"type": "boat"}); !isErr {
		t.Errorf("unknown type accepted: %s", out)
	}
}

func TestRepeaterStatusResolvesPrefix(t *testing.T) {
	f, cs, _ := setup(t)
	f.on("GET /api/v1/contacts", 200, `[{"public_key":"`+keyA+`","name":"Hill","type":2}]`)
	f.on("GET /api/v1/contacts/"+keyA+"/history", 200, `[{"id":1,"public_key":"`+keyA+`","ts":1780315200000,"kind":"status","data":{"battery_mv":4100,"noise_floor":-110}}]`)
	out := mustCall(t, cs, "repeater_status", map[string]any{"key": strings.ToUpper(keyA[:10])})
	rs := f.requests()
	if len(rs) != 2 {
		t.Fatalf("requests = %+v", rs)
	}
	if q := rs[0].Query; q.Get("q") != keyA[:10] {
		t.Errorf("lookup query = %v", q)
	}
	if q := rs[1].Query; q.Get("kind") != "status" || q.Get("limit") != "1" {
		t.Errorf("history query = %v", q)
	}
	var got map[string]any
	decodeOut(t, out, &got)
	if got["key"] != keyA || got["ts"] != "2026-06-01T12:00:00Z" {
		t.Errorf("repeater_status = %s", out)
	}
	if st, _ := got["status"].(map[string]any); st["battery_mv"] != float64(4100) {
		t.Errorf("status = %v", got["status"])
	}
}

func TestRepeaterStatusNoSample(t *testing.T) {
	f, cs, _ := setup(t)
	f.on("GET /api/v1/contacts/"+keyA+"/history", 200, `[]`)
	out, isErr := call(t, cs, "repeater_status", map[string]any{"key": keyA})
	if isErr || !strings.Contains(out, "no stored status") {
		t.Errorf("repeater_status = %s (error %v)", out, isErr)
	}
	if n := len(f.requests()); n != 1 {
		t.Errorf("full key caused %d requests, want 1", n)
	}
}

func TestKeyPrefixAmbiguous(t *testing.T) {
	f, cs, _ := setup(t)
	f.on("GET /api/v1/contacts", 200, contactsJSON)
	out, isErr := call(t, cs, "repeater_status", map[string]any{"key": "0123456789"})
	if !isErr || !strings.Contains(out, "ambiguous") || !strings.Contains(out, keyB[:12]) {
		t.Errorf("ambiguous prefix: %s (error %v)", out, isErr)
	}
}

func TestKeyPrefixUnknownOrInvalid(t *testing.T) {
	f, cs, _ := setup(t)
	f.on("GET /api/v1/contacts", 200, `[{"public_key":"`+keyB+`","name":"0123abcdef"}]`)
	if out, isErr := call(t, cs, "repeater_status", map[string]any{"key": "0123ab"}); !isErr || !strings.Contains(out, "no contact") {
		t.Errorf("unknown prefix: %s", out)
	}
	for _, k := range []string{"zz1234", "0123"} {
		if out, isErr := call(t, cs, "repeater_status", map[string]any{"key": k}); !isErr {
			t.Errorf("key %q accepted: %s", k, out)
		}
	}
}

func historyJSON() string {
	// Newest first, as the API returns it.
	return `[
 {"ts":1780315200000,"kind":"status","data":{"noise_floor":-100,"packets_recv":400,"recv_errors":4,"flood_dups":9,"uptime_secs":4000,"battery_mv":4000,"last_rssi":-80}},
 {"ts":1780311600000,"kind":"status","data":{"noise_floor":-104,"packets_recv":150,"flood_dups":5,"uptime_secs":400,"battery_mv":4050}},
 {"ts":1780308000000,"kind":"status","data":{"noise_floor":-110,"packets_recv":100,"recv_errors":1,"flood_dups":1,"uptime_secs":100,"battery_mv":4100}}
]`
}

func TestRepeaterHistoryPoints(t *testing.T) {
	f, cs, clk := setup(t)
	f.on("GET /api/v1/contacts/"+keyA+"/history", 200, historyJSON())
	out := mustCall(t, cs, "repeater_history", map[string]any{"key": keyA, "since": "-3h", "until": "2026-06-01T10:30:00Z"})
	q := f.last(t).Query
	if q.Get("kind") != "status" || q.Get("since") != ms(clk.t.Add(-3*time.Hour)) || q.Get("limit") != "20000" {
		t.Errorf("query = %v", q)
	}
	var got struct {
		From, To string
		Samples  int
		Points   []map[string]any
	}
	decodeOut(t, out, &got)
	if got.From != "2026-06-01T09:00:00Z" || got.To != "2026-06-01T10:30:00Z" || got.Samples != 1 || len(got.Points) != 1 {
		t.Fatalf("repeater_history = %s", out)
	}
	p := got.Points[0]
	if p["ts"] != "2026-06-01T10:00:00Z" || p["noise_floor"] != float64(-110) || p["battery_mv"] != float64(4100) {
		t.Errorf("point = %v", p)
	}
	if _, ok := p["last_rssi"]; ok {
		t.Error("unrequested field in point")
	}
}

func TestRepeaterHistoryDownsamples(t *testing.T) {
	f, cs, _ := setup(t)
	f.on("GET /api/v1/contacts/"+keyA+"/history", 200, historyJSON())
	out := mustCall(t, cs, "repeater_history", map[string]any{"key": keyA, "max_points": 2})
	var got struct {
		Samples int
		Points  []map[string]any
	}
	decodeOut(t, out, &got)
	if got.Samples != 3 || len(got.Points) != 2 || got.Points[0]["ts"] != "2026-06-01T10:00:00Z" || got.Points[1]["ts"] != "2026-06-01T12:00:00Z" {
		t.Errorf("repeater_history = %s", out)
	}
}

func TestRepeaterHistorySummary(t *testing.T) {
	f, cs, clk := setup(t)
	f.on("GET /api/v1/contacts/"+keyA+"/history", 200, historyJSON())
	out := mustCall(t, cs, "repeater_history", map[string]any{"key": keyA, "summary": true})
	if q := f.last(t).Query; q.Get("since") != ms(clk.t.Add(-24*time.Hour)) {
		t.Errorf("default since = %v", q.Get("since"))
	}
	var got struct {
		Samples int
		Points  []any
		Fields  map[string]stats
	}
	decodeOut(t, out, &got)
	if got.Samples != 3 || got.Points != nil {
		t.Fatalf("repeater_history = %s", out)
	}
	if nf := got.Fields["noise_floor"]; nf.Min != -110 || nf.Median != -104 || nf.Max != -100 {
		t.Errorf("noise_floor = %+v", nf)
	}
	if re := got.Fields["recv_errors"]; re.Count != 2 || re.First != 1 || re.Last != 4 {
		t.Errorf("recv_errors = %+v", re)
	}
}

func TestRecentPackets(t *testing.T) {
	f, cs, clk := setup(t)
	f.on("GET /api/v1/packets", 200, `[{"id":9,"received_at":1780315200000,"snr":7.25,"rssi":-90,"raw":"deadbeef","hash":"ab12","route_type":1,"payload_type":9,"path_len":2,"path":"a1b2","summary":"trace","duplicate":false,"origin":"Hill"}]`)
	out := mustCall(t, cs, "recent_packets", map[string]any{"since": "-1h", "limit": 5, "types": []string{"TRACE", "advert"}})
	q := f.last(t).Query
	if q.Get("since") != ms(clk.t.Add(-time.Hour)) || q.Get("limit") != "5" || q.Get("type") != "9,4" {
		t.Errorf("query = %v", q)
	}
	var got []map[string]any
	decodeOut(t, out, &got)
	if len(got) != 1 {
		t.Fatalf("packets = %s", out)
	}
	p := got[0]
	if p["received_at"] != "2026-06-01T12:00:00Z" || p["type"] != "TRACE" || p["route"] != "FLOOD" || p["path"] != "a1b2" || p["origin"] != "Hill" {
		t.Errorf("packet = %v", p)
	}
	if _, ok := p["raw"]; ok {
		t.Error("raw bytes not dropped")
	}
}

func TestRecentPacketsDefaults(t *testing.T) {
	f, cs, _ := setup(t)
	f.on("GET /api/v1/packets", 200, `[]`)
	mustCall(t, cs, "recent_packets", nil)
	if q := f.last(t).Query; q.Get("limit") != "50" || q.Has("since") || q.Has("type") {
		t.Errorf("default query = %v", q)
	}
	if out, isErr := call(t, cs, "recent_packets", map[string]any{"types": []string{"BOGUS"}}); !isErr {
		t.Errorf("unknown packet type accepted: %s", out)
	}
}

func TestListDiagRuns(t *testing.T) {
	f, cs, _ := setup(t)
	f.on("GET /api/v1/contacts", 200, `[{"public_key":"`+keyA+`"}]`)
	f.on("GET /api/v1/diag/runs", 200, `[{"id":3,"kind":"link_test","params":{"repeater":"`+keyA+`"},"status":"done","result":{"log":[1,2,3]},"user_id":1,"started_at":1780315200000,"finished_at":1780315260000}]`)
	out := mustCall(t, cs, "list_diag_runs", map[string]any{"repeater": keyA[:8], "limit": 5})
	q := f.last(t).Query
	if q.Get("repeater") != keyA || q.Get("limit") != "5" {
		t.Errorf("query = %v", q)
	}
	var got []map[string]any
	decodeOut(t, out, &got)
	if len(got) != 1 || got[0]["started_at"] != "2026-06-01T12:00:00Z" || got[0]["finished_at"] != "2026-06-01T12:01:00Z" || got[0]["kind"] != "link_test" {
		t.Fatalf("runs = %s", out)
	}
	if _, ok := got[0]["result"]; ok {
		t.Error("run list carries results")
	}
}

const runJSON = `{"id":7,"kind":"link_test","params":{"repeater":"` + keyA + `"},"status":"done","user_id":1,"started_at":1780315200000,"finished_at":0,
 "result":{"summary":[{"label":"A","ok":3}],"status_delta":{"packets_recv":4},"log":[{"msg":"x"}],"trace_a":[{"ok":true}],"login":{"ok":true,"password":"hunter2"}}}`

func TestGetDiagRunSummary(t *testing.T) {
	f, cs, _ := setup(t)
	f.on("GET /api/v1/diag/runs/7", 200, runJSON)
	out := mustCall(t, cs, "get_diag_run", map[string]any{"id": 7})
	var got map[string]any
	decodeOut(t, out, &got)
	res, _ := got["result"].(map[string]any)
	if res["summary"] == nil || res["status_delta"] == nil {
		t.Errorf("summary dropped: %s", out)
	}
	for _, k := range []string{"log", "trace_a"} {
		if _, ok := res[k]; ok {
			t.Errorf("%s kept without detail", k)
		}
	}
	if strings.Contains(out, "hunter2") || strings.Contains(out, "password") {
		t.Errorf("secret leaked: %s", out)
	}
	if _, ok := got["finished_at"]; ok {
		t.Error("unfinished run has finished_at")
	}
}

func TestGetDiagRunDetail(t *testing.T) {
	f, cs, _ := setup(t)
	f.on("GET /api/v1/diag/runs/7", 200, runJSON)
	out := mustCall(t, cs, "get_diag_run", map[string]any{"id": 7, "detail": true})
	if !strings.Contains(out, "trace_a") || !strings.Contains(out, `"log"`) || strings.Contains(out, "hunter2") {
		t.Errorf("detail = %s", out)
	}
}

func TestRepeaterNeighbours(t *testing.T) {
	f, cs, _ := setup(t)
	f.on("GET /api/v1/contacts/"+keyA+"/neighbours", 200, `[{"repeater_key":"`+keyA+`","neighbor":"b2c3d4e5","snr":6.5,"heard_secs_ago":120,"ts":1780315200000,"sf":11}]`)
	out := mustCall(t, cs, "repeater_neighbours", map[string]any{"key": keyA})
	var got struct {
		Key        string
		Snapshot   string
		Neighbours []map[string]any
	}
	decodeOut(t, out, &got)
	if got.Key != keyA || got.Snapshot != "2026-06-01T12:00:00Z" || len(got.Neighbours) != 1 {
		t.Fatalf("neighbours = %s", out)
	}
	n := got.Neighbours[0]
	if n["prefix"] != "b2c3d4e5" || n["snr"] != 6.5 || n["heard_secs_ago"] != float64(120) {
		t.Errorf("neighbour = %v", n)
	}
}

// --- errors and scopes -------------------------------------------------------

func TestForbiddenReadSurfacesAPIMessage(t *testing.T) {
	f, cs, _ := setup(t)
	f.on("GET /api/v1/contacts", 403, `{"error":"missing permission: read"}`)
	out, isErr := call(t, cs, "list_contacts", nil)
	if !isErr || !strings.Contains(out, "403") || !strings.Contains(out, "missing permission: read") || !strings.Contains(out, "scope") {
		t.Errorf("403 = %s (error %v)", out, isErr)
	}
}

func TestUnauthorized(t *testing.T) {
	f, cs, _ := setup(t)
	f.on("GET /api/v1/radio", 401, `{"error":"authentication required"}`)
	out, isErr := call(t, cs, "radio_status", nil)
	if !isErr || !strings.Contains(out, "401") || strings.Contains(out, testTok) {
		t.Errorf("401 = %s", out)
	}
}

func TestServerErrorWithoutJSONBody(t *testing.T) {
	f, cs, _ := setup(t)
	f.on("GET /api/v1/radio", 502, `<html>bad gateway</html>`)
	out, isErr := call(t, cs, "radio_status", nil)
	if !isErr || !strings.Contains(out, "502") {
		t.Errorf("502 = %s", out)
	}
}

func TestNoResponseCode(t *testing.T) {
	f, cs, _ := setup(t)
	f.on("POST /api/v1/diag/trace", 504, `{"error":"no response from node","code":"no_response"}`)
	out, isErr := call(t, cs, "trace_path", map[string]any{"hops": []string{"a1"}})
	if !isErr || !strings.Contains(out, "504") || !strings.Contains(out, "no_response") {
		t.Errorf("504 = %s", out)
	}
}

// --- transmit tools ----------------------------------------------------------

func TestTracePath(t *testing.T) {
	f, cs, _ := setup(t)
	f.on("POST /api/v1/diag/trace", 200, `{"id":4,"ok":true,"path":["a1","b2","a1"],"hash_size":1,"snrs":[6.5,4,7],"duration_ms":1500,"route":"remote"}`)
	out := mustCall(t, cs, "trace_path", map[string]any{"hops": []string{"A1", "b2", "a1"}, "target": "b2"})
	req := f.last(t)
	if req.Path != "/api/v1/diag/trace" {
		t.Errorf("path = %s", req.Path)
	}
	var body map[string]any
	decodeOut(t, req.Body, &body)
	if fmt.Sprint(body["hops"]) != "[a1 b2 a1]" || body["hash_size"] != float64(1) || body["target"] != "b2" {
		t.Errorf("body = %s", req.Body)
	}
	if !strings.Contains(out, `"snrs":[6.5,4,7]`) {
		t.Errorf("trace = %s", out)
	}
}

func TestTracePathValidatesHops(t *testing.T) {
	f, cs, _ := setup(t)
	for _, hops := range [][]string{{}, {"zz"}, {"a1", "b2c3"}, {"abc"}} {
		if out, isErr := call(t, cs, "trace_path", map[string]any{"hops": hops}); !isErr {
			t.Errorf("hops %v accepted: %s", hops, out)
		}
	}
	if f.count("POST") != 0 {
		t.Error("invalid trace reached the API")
	}
}

func TestRepeaterCLI(t *testing.T) {
	f, cs, _ := setup(t)
	f.on("POST /api/v1/contacts/"+keyA+"/cli", 200, `{"reply":"v1.2.3"}`)
	out := mustCall(t, cs, "repeater_cli", map[string]any{"key": keyA, "command": "ver"})
	req := f.last(t)
	if req.Body != `{"command":"ver"}` {
		t.Errorf("body = %s", req.Body)
	}
	if !strings.Contains(out, "v1.2.3") {
		t.Errorf("reply = %s", out)
	}
}

func TestRepeaterCLIRefusalSendsNothing(t *testing.T) {
	f, cs, _ := setup(t)
	cases := []map[string]any{
		{"key": keyA, "command": "set guest.password x", "confirm": true},
		{"key": keyA, "command": "reboot"},
	}
	for _, args := range cases {
		if out, isErr := call(t, cs, "repeater_cli", args); !isErr {
			t.Errorf("%v accepted: %s", args, out)
		}
	}
	if f.count("POST") != 0 {
		t.Error("refused command reached the API")
	}
}

func TestRepeaterCLIConfirmedReboot(t *testing.T) {
	f, cs, _ := setup(t)
	f.on("POST /api/v1/contacts/"+keyA+"/cli", 200, `{"reply":"OK"}`)
	mustCall(t, cs, "repeater_cli", map[string]any{"key": keyA, "command": "reboot", "confirm": true})
	if f.last(t).Body != `{"command":"reboot"}` {
		t.Errorf("body = %s", f.last(t).Body)
	}
}

func TestRepeaterClockSync(t *testing.T) {
	f, cs, _ := setup(t)
	f.on("POST /api/v1/contacts/"+keyA+"/cli", 200, `{"reply":"OK - clock set"}`)
	out := mustCall(t, cs, "repeater_clock_sync", map[string]any{"key": keyA})
	if b := f.last(t).Body; b != `{"command":"clock sync"}` {
		t.Errorf("body = %s", b)
	}
	if !strings.Contains(out, "clock set") {
		t.Errorf("reply = %s", out)
	}
}

func TestStartLinkTest(t *testing.T) {
	f, cs, _ := setup(t)
	f.on("POST /api/v1/diag/link-test", 202, `{"id":12}`)
	out := mustCall(t, cs, "start_link_test", map[string]any{"repeater": keyA, "target": "B2", "traces_a": 3, "traces_b": 5})
	var body map[string]any
	decodeOut(t, f.last(t).Body, &body)
	want := map[string]any{"repeater": keyA, "target": "b2", "traces_a": float64(3), "traces_b": float64(5), "skip_cli": true, "no_clock_sync": true, "login": false}
	for k, v := range want {
		if body[k] != v {
			t.Errorf("%s = %v, want %v (body %s)", k, body[k], v, f.last(t).Body)
		}
	}
	if !strings.Contains(out, `"id":12`) || !strings.Contains(out, "get_diag_run") {
		t.Errorf("start_link_test = %s", out)
	}
}

func TestStartLinkTestAdminSteps(t *testing.T) {
	f, cs, _ := setup(t)
	f.on("POST /api/v1/diag/link-test", 202, `{"id":13}`)
	mustCall(t, cs, "start_link_test", map[string]any{"repeater": keyA, "cli": true, "clock_sync": true, "login": true})
	var body map[string]any
	decodeOut(t, f.last(t).Body, &body)
	if body["skip_cli"] != false || body["no_clock_sync"] != false || body["login"] != true {
		t.Errorf("body = %s", f.last(t).Body)
	}
}

// --- throttle across tools ---------------------------------------------------

func TestTransmitThrottleAcrossTools(t *testing.T) {
	f, cs, clk := setup(t)
	f.on("POST /api/v1/diag/trace", 200, `{"ok":true}`)
	f.on("POST /api/v1/contacts/"+keyA+"/cli", 200, `{"reply":"OK"}`)
	f.on("GET /api/v1/radio", 200, `{}`)
	mustCall(t, cs, "trace_path", map[string]any{"hops": []string{"a1"}})
	clk.advance(10 * time.Second)
	out, isErr := call(t, cs, "repeater_clock_sync", map[string]any{"key": keyA})
	if !isErr || !strings.Contains(out, "wait 20s") {
		t.Errorf("throttled call = %s (error %v)", out, isErr)
	}
	mustCall(t, cs, "radio_status", nil) // reads are not throttled
	if n := f.count("POST"); n != 1 {
		t.Errorf("%d transmissions reached the API, want 1", n)
	}
	clk.advance(20 * time.Second)
	mustCall(t, cs, "repeater_clock_sync", map[string]any{"key": keyA})
	if n := f.count("POST"); n != 2 {
		t.Errorf("%d transmissions, want 2", n)
	}
}

func TestForbiddenTransmitReleasesThrottle(t *testing.T) {
	f, cs, _ := setup(t)
	f.on("POST /api/v1/contacts/"+keyA+"/cli", 403, `{"error":"missing permission: repeater:admin"}`)
	f.on("POST /api/v1/diag/trace", 200, `{"ok":true}`)
	out, isErr := call(t, cs, "repeater_cli", map[string]any{"key": keyA, "command": "ver"})
	if !isErr || !strings.Contains(out, "403") || !strings.Contains(out, "repeater:admin") {
		t.Errorf("403 = %s", out)
	}
	mustCall(t, cs, "trace_path", map[string]any{"hops": []string{"a1"}})
}

func TestRadioOfflineReleasesThrottle(t *testing.T) {
	f, cs, _ := setup(t)
	f.on("POST /api/v1/diag/trace", 503, `{"error":"radio is not connected"}`)
	_, _ = call(t, cs, "trace_path", map[string]any{"hops": []string{"a1"}})
	out, _ := call(t, cs, "trace_path", map[string]any{"hops": []string{"a1"}})
	if strings.Contains(out, "throttle") {
		t.Errorf("an offline radio sent nothing but used the window: %s", out)
	}
}

func TestFailedTransmitHoldsThrottle(t *testing.T) {
	f, cs, _ := setup(t)
	f.on("POST /api/v1/diag/trace", 504, `{"error":"no response","code":"no_response"}`)
	_, _ = call(t, cs, "trace_path", map[string]any{"hops": []string{"a1"}})
	if out, isErr := call(t, cs, "trace_path", map[string]any{"hops": []string{"a1"}}); !isErr || !strings.Contains(out, "wait") {
		t.Errorf("call after a sent-but-unanswered trace = %s", out)
	}
}
