// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package api

import (
	"context"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/vavallee/hoplight/internal/events"
)

func TestWebSocketClosesAfterLogout(t *testing.T) {
	e := newEnv(t)
	s := e.login(t, "v", "viewer")
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	c, resp, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(e.srv.URL, "http")+"/api/v1/ws",
		&websocket.DialOptions{HTTPClient: s.c, HTTPHeader: http.Header{"Origin": []string{e.srv.URL}}})
	if err != nil {
		t.Fatal(err)
	}
	if resp.Body != nil {
		_ = resp.Body.Close()
	}
	defer func() { _ = c.CloseNow() }()
	if _, _, err := c.Read(ctx); err != nil { // hello
		t.Fatal(err)
	}
	if code, _ := s.do(t, "POST", "/api/v1/auth/logout", "", map[string]string{"Origin": e.srv.URL}); code != http.StatusOK {
		t.Fatalf("logout: %d", code)
	}
	time.Sleep(1100 * time.Millisecond)
	e.bus.Publish(events.LogLine, map[string]string{"msg": "after logout"})
	_, msg, err := c.Read(ctx)
	if websocket.CloseStatus(err) != websocket.StatusPolicyViolation {
		t.Fatalf("socket after logout: msg=%s err=%v, want policy-violation close", msg, err)
	}
}
