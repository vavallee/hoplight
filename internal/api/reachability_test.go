// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package api

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"github.com/vavallee/hoplight/internal/meshcore/packet"
	"github.com/vavallee/hoplight/internal/store"
)

func TestContactReachabilityEndpoint(t *testing.T) {
	e := newEnv(t)
	viewer := e.login(t, "v", "viewer")
	ctx := context.Background()
	rep := "c0ffee01aa11bb22cc33dd44ee55ff66778899aabbccddeeff00112233445566"
	quiet := "b0b0cafe00112233445566778899aabbccddeeff00112233445566778899aabb"
	for _, c := range []store.ContactFromRadio{
		{PublicKey: rep, Name: "Pine Hill RPT", Type: 2, OutPathLen: 2, OutPath: "a1b2"},
		{PublicKey: quiet, Name: "Quiet RPT", Type: 2, OutPathLen: 255},
	} {
		if _, err := e.store.UpsertRadioContact(ctx, c); err != nil {
			t.Fatal(err)
		}
	}
	if err := e.store.InsertTelemetry(ctx, rep, "status", map[string]int{}); err != nil {
		t.Fatal(err)
	}
	if err := e.store.TouchContactHeard(ctx, rep, nil, nil, nil); err != nil {
		t.Fatal(err)
	}

	code, body := viewer.do(t, "GET", "/api/v1/contacts/"+rep+"/reachability", "", nil)
	if code != 200 {
		t.Fatalf("%d %s", code, body)
	}
	var got struct {
		PublicKey     string `json:"public_key"`
		State         string `json:"state"`
		Since         *int64 `json:"since"`
		LastReplyAt   *int64 `json:"last_reply_at"`
		LastReplyKind string `json:"last_reply_kind"`
		LastHeardAt   *int64 `json:"last_heard_at"`
		Expected      *int64 `json:"expected_interval_secs"`
		Window        int64  `json:"reply_window_secs"`
		Route         string `json:"route"`
		Hops          *int   `json:"hops"`
		RouteSource   string `json:"route_source"`
		OutPath       string `json:"out_path"`
		OutPathLen    int    `json:"out_path_len"`
		Path          []struct {
			Hash string `json:"hash"`
		} `json:"path"`
	}
	if err := json.Unmarshal([]byte(body), &got); err != nil {
		t.Fatal(err, body)
	}
	if got.PublicKey != rep || got.State != "answering" || got.LastReplyKind != "status" || got.LastReplyAt == nil || got.LastHeardAt == nil {
		t.Errorf("state: %s", body)
	}
	if got.Expected != nil || got.Window != 3600 {
		t.Errorf("not polled: expected %v window %d", got.Expected, got.Window)
	}
	if got.Route != "remote" || got.Hops == nil || *got.Hops != 2 || got.RouteSource != "out_path" || got.OutPath != "a1b2" ||
		got.OutPathLen != 2 || len(got.Path) != 2 || got.Path[0].Hash != "a1" {
		t.Errorf("route: %s", body)
	}

	_, body = viewer.do(t, "GET", "/api/v1/contacts/"+quiet+"/reachability", "", nil)
	var q struct {
		State string `json:"state"`
		Route string `json:"route"`
		Path  []any  `json:"path"`
	}
	if err := json.Unmarshal([]byte(body), &q); err != nil || q.State != "never_replied" || q.Route != "unknown" || q.Path == nil {
		t.Errorf("quiet: %v %s", err, body)
	}

	if code, _ := viewer.do(t, "GET", "/api/v1/contacts/"+"00"+rep[2:]+"/reachability", "", nil); code != 404 {
		t.Errorf("unknown contact: %d", code)
	}
	if code, _ := viewer.do(t, "GET", "/api/v1/contacts/zz/reachability", "", nil); code != 400 {
		t.Errorf("bad key: %d", code)
	}
}

func TestRepeatersListCarriesReachability(t *testing.T) {
	e := newEnv(t)
	viewer := e.login(t, "v", "viewer")
	ctx := context.Background()
	rep := "c0ffee01aa11bb22cc33dd44ee55ff66778899aabbccddeeff00112233445566"
	if _, err := e.store.UpsertRadioContact(ctx, store.ContactFromRadio{PublicKey: rep, Name: "Pine Hill RPT", Type: 2, OutPathLen: 255}); err != nil {
		t.Fatal(err)
	}
	// A flood packet relayed by "c0" makes the repeater appear in the list.
	if _, _, err := e.store.InsertPacket(ctx, &store.Packet{ReceivedAt: time.Now().UnixMilli(), Raw: []byte{0}, Hash: "h1",
		RouteType: packet.RouteFlood, PayloadType: 5, PathLen: 1, Path: "c0"}); err != nil {
		t.Fatal(err)
	}
	if err := e.store.InsertTelemetry(ctx, rep, "status", map[string]int{}); err != nil {
		t.Fatal(err)
	}
	code, body := viewer.do(t, "GET", "/api/v1/network/repeaters", "", nil)
	if code != 200 {
		t.Fatalf("%d %s", code, body)
	}
	var list []struct {
		Key          string `json:"key"`
		Reachability *struct {
			State string `json:"state"`
		} `json:"reachability"`
	}
	if err := json.Unmarshal([]byte(body), &list); err != nil {
		t.Fatal(err)
	}
	if len(list) != 1 || list[0].Key != rep || list[0].Reachability == nil || list[0].Reachability.State != "answering" {
		t.Errorf("list: %s", body)
	}
}

func TestReachabilityReportsAttempts(t *testing.T) {
	e := newEnv(t)
	viewer := e.login(t, "v", "viewer")
	ctx := context.Background()
	rep := "c0ffee01aa11bb22cc33dd44ee55ff66778899aabbccddeeff00112233445566"
	if _, err := e.store.UpsertRadioContact(ctx, store.ContactFromRadio{PublicKey: rep, Name: "Pine Hill RPT", Type: 2, OutPathLen: 255}); err != nil {
		t.Fatal(err)
	}
	type reach struct {
		State         string `json:"state"`
		Attempts      *int   `json:"attempts_since_reply"`
		LastAttemptAt *int64 `json:"last_attempt_at"`
		LastReplyKind string `json:"last_reply_kind"`
	}
	read := func() reach {
		t.Helper()
		_, body := viewer.do(t, "GET", "/api/v1/contacts/"+rep+"/reachability", "", nil)
		var r reach
		if err := json.Unmarshal([]byte(body), &r); err != nil || r.Attempts == nil {
			t.Fatalf("%v %s", err, body)
		}
		return r
	}
	if r := read(); r.State != "never_replied" || *r.Attempts != 0 || r.LastAttemptAt != nil {
		t.Errorf("not asked: %+v", r)
	}
	at := time.Now().Add(-10 * time.Minute)
	for range 2 {
		if err := e.store.RecordRequest(ctx, rep, store.ReplyStatus, at, false, nil); err != nil {
			t.Fatal(err)
		}
	}
	if r := read(); r.State != "never_replied" || *r.Attempts != 2 || r.LastAttemptAt == nil || *r.LastAttemptAt != at.UnixMilli() {
		t.Errorf("asked twice: %+v", r)
	}
	if err := e.store.RecordRequest(ctx, rep, store.ReplyCLI, time.Now(), true, nil); err != nil {
		t.Fatal(err)
	}
	if r := read(); r.State != "answering" || r.LastReplyKind != "cli" || *r.Attempts != 0 {
		t.Errorf("answered: %+v", r)
	}
}

func TestRadioTxState(t *testing.T) {
	e := newEnv(t)
	viewer := e.login(t, "v", "viewer")
	code, body := viewer.do(t, "GET", "/api/v1/radio/tx", "", nil)
	if code != 200 {
		t.Fatalf("%d %s", code, body)
	}
	var got map[string]any
	if err := json.Unmarshal([]byte(body), &got); err != nil {
		t.Fatal(err)
	}
	for _, k := range []string{"min_gap_ms", "next_allowed_at", "queued", "estimated_wait_ms", "queue_limit_ms", "busy", "user_limit_per_minute", "user_used"} {
		if _, ok := got[k]; !ok {
			t.Errorf("missing %q in %s", k, body)
		}
	}
	if got["next_allowed_at"] != nil || got["queued"].(float64) != 0 || got["user_limit_per_minute"].(float64) <= 0 {
		t.Errorf("idle state: %s", body)
	}
	if code, _ := (session{c: &http.Client{}, base: viewer.base}).do(t, "GET", "/api/v1/radio/tx", "", nil); code != 401 {
		t.Errorf("anonymous: %d", code)
	}
}
