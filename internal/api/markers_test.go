// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package api

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/vavallee/hoplight/internal/events"
	"github.com/vavallee/hoplight/internal/lora"
	"github.com/vavallee/hoplight/internal/store"
)

func markerEnv(t *testing.T) env {
	t.Helper()
	e := newEnv(t)
	if _, _, err := e.store.AdvertSeen(context.Background(), key, "Pine Hill RPT", 2, 100, nil, nil, nil, nil, 0); err != nil {
		t.Fatal(err)
	}
	return e
}

func TestMarkerPermissions(t *testing.T) {
	e := markerEnv(t)
	viewer, operator := e.login(t, "v", "viewer"), e.login(t, "o", "operator")
	base := "/api/v1/contacts/" + key + "/markers"
	body := `{"kind":"note","label":"x"}`

	if code, _ := viewer.do(t, "GET", base, "", nil); code != 200 {
		t.Errorf("viewer list: %d", code)
	}
	for _, c := range []struct{ method, path, body string }{
		{"POST", base, body}, {"PATCH", base + "/1", `{"label":"y"}`}, {"DELETE", base + "/1", ""},
	} {
		if code, _ := viewer.do(t, c.method, c.path, c.body, nil); code != 403 {
			t.Errorf("viewer %s %s: %d, want 403", c.method, c.path, code)
		}
	}
	if code, b := operator.do(t, "POST", base, body, nil); code != 201 {
		t.Errorf("operator create: %d %s", code, b)
	}
}

func TestMarkerCRUDAuditAndEvents(t *testing.T) {
	e := markerEnv(t)
	op := e.login(t, "o", "operator")
	base := "/api/v1/contacts/" + key + "/markers"
	sub := e.bus.Subscribe(16, func(ev events.Event) bool {
		return strings.HasPrefix(ev.Type, "marker.")
	})
	defer sub.Close()

	code, b := op.do(t, "POST", base, `{"at":"2026-12-01T10:00:00Z","kind":"antenna","label":"Moved east","note":"2 m","readings":{"snr_db":4.5}}`, nil)
	if code != 201 {
		t.Fatalf("create: %d %s", code, b)
	}
	var m store.Marker
	if err := json.Unmarshal([]byte(b), &m); err != nil || m.ID == 0 || m.PublicKey != key || m.Kind != "antenna" || m.At.Format(time.RFC3339) != "2026-12-01T10:00:00Z" {
		t.Fatalf("created: %+v %v %s", m, err, b)
	}
	if !strings.Contains(b, `"at":"2026-12-01T10:00:00Z"`) || !strings.Contains(b, `"readings":{"snr_db":4.5}`) {
		t.Errorf("wire format: %s", b)
	}

	// default at is now
	before := time.Now().Add(-2 * time.Second)
	code, b = op.do(t, "POST", base, `{"kind":"power","label":"Battery swapped"}`, nil)
	var m2 store.Marker
	if code != 201 || json.Unmarshal([]byte(b), &m2) != nil || m2.At.Before(before) || m2.At.After(time.Now().Add(2*time.Second)) {
		t.Fatalf("default at: %d %s", code, b)
	}

	code, b = op.do(t, "GET", base+"?from=2026-11-30T00:00:00Z&to=2026-12-02T00:00:00Z", "", nil)
	var list []store.Marker
	if code != 200 || json.Unmarshal([]byte(b), &list) != nil || len(list) != 1 || list[0].ID != m.ID {
		t.Fatalf("range list: %d %s", code, b)
	}
	if code, b = op.do(t, "GET", base, "", nil); !strings.HasPrefix(b, "[") || code != 200 {
		t.Errorf("list: %d %s", code, b)
	}

	code, b = op.do(t, "PATCH", fmt.Sprintf("%s/%d", base, m.ID), `{"label":"Moved 3 m east"}`, nil)
	if code != 200 || !strings.Contains(b, "Moved 3 m east") {
		t.Fatalf("patch: %d %s", code, b)
	}
	if code, _ = op.do(t, "DELETE", fmt.Sprintf("%s/%d", base, m.ID), "", nil); code != 204 {
		t.Fatalf("delete: %d", code)
	}
	if code, _ = op.do(t, "DELETE", fmt.Sprintf("%s/%d", base, m.ID), "", nil); code != 404 {
		t.Errorf("second delete: %d", code)
	}

	var got []string
	for len(got) < 4 {
		select {
		case ev := <-sub.C:
			got = append(got, ev.Type)
		case <-time.After(time.Second):
			t.Fatalf("bus events: %v", got)
		}
	}
	if strings.Join(got, " ") != "marker.created marker.created marker.updated marker.deleted" {
		t.Errorf("bus events: %v", got)
	}

	audit, err := e.store.ListAudit(context.Background(), 0, 50, "")
	if err != nil {
		t.Fatal(err)
	}
	seen := map[string]int{}
	for _, a := range audit {
		if strings.HasPrefix(a.Action, "marker.") {
			seen[a.Action+"/"+a.Outcome]++
			if a.Target != key || a.Actor != "o" {
				t.Errorf("audit target/actor: %+v", a)
			}
		}
	}
	if seen["marker.create/ok"] != 2 || seen["marker.update/ok"] != 1 || seen["marker.delete/ok"] != 1 || seen["marker.delete/error"] != 1 {
		t.Errorf("audit: %v", seen)
	}
}

func TestMarkerValidation(t *testing.T) {
	e := markerEnv(t)
	op := e.login(t, "o", "operator")
	base := "/api/v1/contacts/" + key + "/markers"
	for name, c := range map[string]struct {
		method, path, body string
		want               int
	}{
		"bad key":         {"POST", "/api/v1/contacts/zz/markers", `{"kind":"note","label":"x"}`, 400},
		"unknown contact": {"POST", "/api/v1/contacts/" + strings.Repeat("cd", 32) + "/markers", `{"kind":"note","label":"x"}`, 404},
		"empty body":      {"POST", base, ``, 400},
		"unknown field":   {"POST", base, `{"kind":"note","label":"x","color":"red"}`, 400},
		"missing kind":    {"POST", base, `{"label":"x"}`, 400},
		"bad kind":        {"POST", base, `{"kind":"weather","label":"x"}`, 400},
		"missing label":   {"POST", base, `{"kind":"note"}`, 400},
		"blank label":     {"POST", base, `{"kind":"note","label":"   "}`, 400},
		"long label":      {"POST", base, `{"kind":"note","label":"` + strings.Repeat("x", 81) + `"}`, 400},
		"long note":       {"POST", base, `{"kind":"note","label":"x","note":"` + strings.Repeat("n", 1001) + `"}`, 400},
		"bad at":          {"POST", base, `{"kind":"note","label":"x","at":"yesterday"}`, 400},
		"readings array":  {"POST", base, `{"kind":"note","label":"x","readings":[1]}`, 400},
		"readings string": {"POST", base, `{"kind":"note","label":"x","readings":"a"}`, 400},
		"readings big":    {"POST", base, `{"kind":"note","label":"x","readings":{"a":"` + strings.Repeat("y", 2100) + `"}}`, 400},
		"from not a time": {"GET", base + "?from=1", "", 400},
		"to not a time":   {"GET", base + "?to=x", "", 400},
		"patch bad id":    {"PATCH", base + "/abc", `{"label":"x"}`, 400},
		"patch missing":   {"PATCH", base + "/999", `{"label":"x"}`, 404},
		"patch empty":     {"PATCH", base + "/999", `{}`, 400},
		"patch readings":  {"PATCH", base + "/999", `{"readings":{}}`, 400},
		"delete bad id":   {"DELETE", base + "/abc", "", 400},
	} {
		if code, b := op.do(t, c.method, c.path, c.body, nil); code != c.want {
			t.Errorf("%s: %d %s, want %d", name, code, b, c.want)
		}
	}
	_, b0 := op.do(t, "POST", base, `{"kind":"note","label":"y"}`, nil)
	var m0 store.Marker
	_ = json.Unmarshal([]byte(b0), &m0)
	if code, b := op.do(t, "PATCH", fmt.Sprintf("%s/%d", base, m0.ID), `{"kind":"weather"}`, nil); code != 400 {
		t.Errorf("patch bad kind: %d %s", code, b)
	}
	// a marker is only reachable through its own node's key
	other := strings.Repeat("cd", 32)
	_, _, _ = e.store.AdvertSeen(context.Background(), other, "Ridge RPT", 2, 100, nil, nil, nil, nil, 0)
	_, b := op.do(t, "POST", base, `{"kind":"note","label":"x"}`, nil)
	var m store.Marker
	_ = json.Unmarshal([]byte(b), &m)
	if code, _ := op.do(t, "DELETE", fmt.Sprintf("/api/v1/contacts/%s/markers/%d", other, m.ID), "", nil); code != 404 {
		t.Errorf("delete via another node: %d", code)
	}
}

func TestRadioResponseCarriesDecodeLimits(t *testing.T) {
	e := newEnv(t)
	v := e.login(t, "v", "viewer")
	code, b := v.do(t, "GET", "/api/v1/radio", "", nil)
	var out struct {
		Limit  *float64     `json:"decode_limit_db"`
		Limits []lora.Limit `json:"decode_limits"`
	}
	if code != 200 || json.Unmarshal([]byte(b), &out) != nil {
		t.Fatalf("%d %s", code, b)
	}
	if len(out.Limits) != 8 || out.Limits[2].SF != 7 || out.Limits[2].SNRLimitDB != -7.5 {
		t.Errorf("table: %+v", out.Limits)
	}
	if out.Limit != nil { // the test radio is not connected, so there is no spreading factor
		t.Errorf("limit without a radio: %v", *out.Limit)
	}
	if !strings.Contains(b, `"decode_limit_db":null`) {
		t.Errorf("decode_limit_db must be present as null: %s", b)
	}
}

func TestDiagRunsRepeaterFilter(t *testing.T) {
	e := markerEnv(t)
	viewer := e.login(t, "v", "viewer")
	other := strings.Repeat("cd", 32)
	ctx := context.Background()
	if _, err := e.store.CreateDiagRun(ctx, "link_test", map[string]any{"repeater": key}, nil); err != nil {
		t.Fatal(err)
	}
	if _, err := e.store.CreateDiagRun(ctx, "link_test", map[string]any{"repeater": other}, nil); err != nil {
		t.Fatal(err)
	}
	ids := func(path string) (int, []int64) {
		code, b := viewer.do(t, "GET", path, "", nil)
		var runs []struct {
			ID int64 `json:"id"`
		}
		if code == 200 {
			if err := json.Unmarshal([]byte(b), &runs); err != nil {
				t.Fatal(err)
			}
		}
		out := []int64{}
		for _, r := range runs {
			out = append(out, r.ID)
		}
		return code, out
	}
	if code, all := ids("/api/v1/diag/runs"); code != 200 || len(all) != 2 {
		t.Errorf("unfiltered list: %d %v", code, all)
	}
	if code, got := ids("/api/v1/diag/runs?repeater=" + strings.ToUpper(key)); code != 200 || len(got) != 1 || got[0] != 1 {
		t.Errorf("filtered list (viewer, read permission): %d %v", code, got)
	}
	if code, _ := ids("/api/v1/diag/runs?repeater=nothex"); code != 400 {
		t.Errorf("a repeater that is not a full key: %d, want 400", code)
	}
}
