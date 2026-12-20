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

func TestIntegrationConfigIsEncryptedAtRest(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	cfg := json.RawMessage(`{"url":"https://hooks.example.net/x","token":"tok-123456"}`)
	in, err := s.CreateIntegration(ctx, "webhook", "alerts", true, cfg)
	if err != nil {
		t.Fatal(err)
	}
	var raw []byte
	if err := s.DB.QueryRowContext(ctx, `SELECT config FROM integrations WHERE id = ?`, in.ID).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), "tok-123456") || strings.Contains(string(raw), "hooks.example.net") {
		t.Fatal("integration credentials stored in plain text")
	}
	if string(in.Config) != string(cfg) || !in.Enabled || in.Type != "webhook" {
		t.Errorf("%+v", in)
	}
}

func TestIntegrationUpdateResultAndDelete(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	clock := fixedClock(t, time.Unix(1000, 0))
	in, _ := s.CreateIntegration(ctx, "apprise", "a", true, json.RawMessage(`{"v":1}`))
	*clock = clock.Add(time.Minute)
	if err := s.UpdateIntegration(ctx, in.ID, "renamed", false, json.RawMessage(`{"v":2}`)); err != nil {
		t.Fatal(err)
	}
	got, _ := s.IntegrationByID(ctx, in.ID)
	if got.Name != "renamed" || got.Enabled || string(got.Config) != `{"v":2}` || got.UpdatedAt != 1060 || got.CreatedAt != 1000 {
		t.Errorf("%+v", got)
	}
	if err := s.IntegrationResult(ctx, in.ID, "connection refused"); err != nil {
		t.Fatal(err)
	}
	if got, _ = s.IntegrationByID(ctx, in.ID); got.LastError != "connection refused" || got.LastOKAt != 0 {
		t.Errorf("failure: %+v", got)
	}
	if err := s.IntegrationResult(ctx, in.ID, ""); err != nil {
		t.Fatal(err)
	}
	if got, _ = s.IntegrationByID(ctx, in.ID); got.LastError != "" || got.LastOKAt != 1060 {
		t.Errorf("success clears the error: %+v", got)
	}
	if all, _ := s.ListIntegrations(ctx); len(all) != 1 {
		t.Errorf("list: %d", len(all))
	}
	if err := s.DeleteIntegration(ctx, in.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.IntegrationByID(ctx, in.ID); !errors.Is(err, ErrNotFound) {
		t.Errorf("deleted integration: %v", err)
	}
}

func TestIntegrationsWithAnotherKeyAreUnreadableNotGarbled(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	if _, err := s.CreateIntegration(ctx, "webhook", "a", true, json.RawMessage(`{}`)); err != nil {
		t.Fatal(err)
	}
	s.Box = newBox(t, 9)
	if _, err := s.ListIntegrations(ctx); err == nil {
		t.Fatal("integrations decrypted with the wrong key")
	}
}

func TestAuditLog(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	clock := fixedClock(t, time.UnixMilli(1_000_000))
	u := mustUser(t, s, "admin", "admin")
	for _, e := range []AuditEntry{
		{Actor: "admin", UserID: &u.ID, Action: "user.create", Target: "bob"},
		{Actor: "admin", Action: "auth.login", Outcome: "denied", Detail: json.RawMessage(`{"why":"password"}`), IP: "203.0.113.7"},
		{Actor: "admin", Action: "user.delete", Target: "bob"},
	} {
		*clock = clock.Add(time.Hour)
		if err := s.Audit(ctx, e); err != nil {
			t.Fatal(err)
		}
	}
	all, err := s.ListAudit(ctx, 0, 0, "")
	if err != nil || len(all) != 3 || all[0].Action != "user.delete" {
		t.Fatalf("newest first: %+v %v", all, err)
	}
	if all[0].Outcome != "ok" || string(all[0].Detail) != "{}" {
		t.Errorf("defaults: %+v", all[0])
	}
	if all[1].Outcome != "denied" || all[1].IP != "203.0.113.7" || string(all[1].Detail) != `{"why":"password"}` {
		t.Errorf("%+v", all[1])
	}
	if users, _ := s.ListAudit(ctx, 0, 10, "user."); len(users) != 2 {
		t.Errorf("action prefix filter: %d", len(users))
	}
	if page, _ := s.ListAudit(ctx, all[0].ID, 10, ""); len(page) != 2 {
		t.Errorf("before id: %d", len(page))
	}
	if err := s.PurgeAudit(ctx, clock.Add(-90*time.Minute)); err != nil {
		t.Fatal(err)
	}
	if left, _ := s.ListAudit(ctx, 0, 0, ""); len(left) != 2 {
		t.Errorf("after purge: %d", len(left))
	}
}

func TestDiagRunLifecycle(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	clock := fixedClock(t, time.UnixMilli(5_000))
	u := mustUser(t, s, "op", "operator")
	id, err := s.CreateDiagRun(ctx, "trace", map[string]int{"count": 3}, &u.ID)
	if err != nil {
		t.Fatal(err)
	}
	run, _ := s.DiagRunByID(ctx, id)
	if run.Status != "running" || string(run.Params) != `{"count":3}` || run.UserID == nil || run.FinishedAt != 0 {
		t.Fatalf("%+v", run)
	}
	*clock = clock.Add(2 * time.Second)
	if err := s.UpdateDiagRun(ctx, id, "running", map[string]string{"step": "1"}, false); err != nil {
		t.Fatal(err)
	}
	if run, _ = s.DiagRunByID(ctx, id); run.FinishedAt != 0 {
		t.Error("progress must not finish the run")
	}
	if err := s.UpdateDiagRun(ctx, id, "done", map[string]string{"step": "2"}, true); err != nil {
		t.Fatal(err)
	}
	if run, _ = s.DiagRunByID(ctx, id); run.Status != "done" || run.FinishedAt != 7_000 || string(run.Result) != `{"step":"2"}` {
		t.Errorf("%+v", run)
	}
	stale, _ := s.CreateDiagRun(ctx, "linktest", nil, nil)
	if err := s.UpdateDiagRun(ctx, stale, "running", map[string]any{"kind": "link_test", "log": []string{"login ok"}}, false); err != nil {
		t.Fatal(err)
	}
	bare, _ := s.CreateDiagRun(ctx, "linktest", nil, nil) // never wrote progress: result is the column default
	if err := s.FailStaleDiagRuns(ctx); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.DiagRunByID(ctx, stale); got.Status != "failed" || got.FinishedAt == 0 {
		t.Errorf("a run left running by a crash: %+v", got)
	} else if string(got.Result) != `{"kind":"link_test","log":["login ok"],"error":"`+StaleDiagRunError+`"}` {
		t.Errorf("progress must be kept and the reason added: %s", got.Result)
	}
	if got, _ := s.DiagRunByID(ctx, bare); string(got.Result) != `{"error":"`+StaleDiagRunError+`"}` {
		t.Errorf("run without progress: %s", got.Result)
	}
	if got, _ := s.DiagRunByID(ctx, id); got.Status != "done" {
		t.Error("a finished run must not be failed")
	}
	if list, _ := s.ListDiagRuns(ctx, 0); len(list) != 3 || list[0].ID != bare {
		t.Errorf("list: %+v", list)
	}
	if _, err := s.DiagRunByID(ctx, 999); !errors.Is(err, ErrNotFound) {
		t.Errorf("missing run: %v", err)
	}
}

func TestContactLocalMetadata(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	_, _, _ = s.AdvertSeen(ctx, keyHilltop, "Hilltop", 2, 100, nil, nil, nil, nil, 0)
	yes, note := true, "on the hill"
	if err := s.UpdateContactMeta(ctx, strings.ToUpper(keyHilltop), &yes, &yes, &note); err != nil {
		t.Fatal(err)
	}
	c, _ := s.ContactByKey(ctx, keyHilltop)
	if !c.Favorite || !c.Blocked || c.Notes != "on the hill" {
		t.Fatalf("%+v", c)
	}
	if err := s.UpdateContactMeta(ctx, keyHilltop, nil, nil, nil); err != nil {
		t.Fatal(err)
	}
	if c, _ = s.ContactByKey(ctx, keyHilltop); !c.Favorite || c.Notes != "on the hill" {
		t.Error("nil fields must leave values alone")
	}
	if err := s.SetContactPath(ctx, keyHilltop, 2, "aabb"); err != nil {
		t.Fatal(err)
	}
	if err := s.SetContactOnRadio(ctx, keyHilltop, true); err != nil {
		t.Fatal(err)
	}
	if c, _ = s.ContactByKey(ctx, keyHilltop); c.OutPathLen != 2 || c.OutPath != "aabb" || !c.OnRadio {
		t.Errorf("%+v", c)
	}
	if err := s.ClearOnRadio(ctx); err != nil {
		t.Fatal(err)
	}
	if c, _ = s.ContactByKey(ctx, keyHilltop); c.OnRadio {
		t.Error("still on radio")
	}
	if err := s.DeleteContact(ctx, keyHilltop); err != nil {
		t.Fatal(err)
	}
	if _, err := s.ContactByKey(ctx, keyHilltop); !errors.Is(err, ErrNotFound) {
		t.Errorf("deleted contact: %v", err)
	}
}

func TestListDiagRunsFor(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	a, b := strings.Repeat("ab", 32), strings.Repeat("cd", 32)
	mk := func(kind string, params any) int64 {
		id, err := s.CreateDiagRun(ctx, kind, params, nil)
		if err != nil {
			t.Fatal(err)
		}
		return id
	}
	lt := mk("link_test", map[string]any{"repeater": a, "target": "cd"})
	other := mk("link_test", map[string]any{"repeater": b})
	rt := mk("repeat_trace", map[string]any{"hops": []string{"ab"}, "target": strings.ToUpper(a)})
	mk("repeat_trace", map[string]any{"hops": []string{"cd"}, "target": b})
	mk("trace", nil)
	_ = other

	got, err := s.ListDiagRunsFor(ctx, strings.ToUpper(a), 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || got[0].ID != rt || got[1].ID != lt {
		t.Fatalf("runs for the repeater: %+v", got)
	}
	if none, err := s.ListDiagRunsFor(ctx, strings.Repeat("ef", 32), 10); err != nil || len(none) != 0 || none == nil {
		t.Fatalf("no runs: %v %v", none, err)
	}
	if one, _ := s.ListDiagRunsFor(ctx, a, 1); len(one) != 1 || one[0].ID != rt {
		t.Fatalf("limit: %+v", one)
	}
}
