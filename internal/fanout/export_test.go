// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package fanout

import (
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/vavallee/hoplight/internal/events"
	"github.com/vavallee/hoplight/internal/secretbox"
	"github.com/vavallee/hoplight/internal/store"
	"github.com/vavallee/hoplight/internal/tsdb"
)

func testPoint() tsdb.Point {
	return tsdb.Point{Measurement: tsdb.MRadio, Tags: map[string]string{}, Fields: map[string]float64{"noise_floor_dbm": -112}, Time: time.UnixMilli(1765360000000)}
}

type influxReq struct {
	path, query, auth, body string
	user, pass              string
}

func influxServer(t *testing.T, status int) (*httptest.Server, *[]influxReq) {
	t.Helper()
	var mu sync.Mutex
	var got []influxReq
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		zr, err := gzip.NewReader(r.Body)
		if err != nil {
			t.Errorf("body not gzip: %v", err)
			return
		}
		b, _ := io.ReadAll(zr)
		u, p, _ := r.BasicAuth()
		mu.Lock()
		got = append(got, influxReq{r.URL.Path, r.URL.RawQuery, r.Header.Get("Authorization"), string(b), u, p})
		mu.Unlock()
		w.WriteHeader(status)
		if status != 204 {
			_, _ = w.Write([]byte(`{"code":"invalid","message":"bad timestamp"}`))
		}
	}))
	t.Cleanup(srv.Close)
	return srv, &got
}

func newTestInflux(t *testing.T, cfg map[string]any) *influx {
	t.Helper()
	raw, _ := json.Marshal(cfg)
	s, err := newInflux(raw, Policy{})
	if err != nil {
		t.Fatal(err)
	}
	s.client = http.DefaultClient // the policy refuses loopback
	return s
}

func TestInfluxV2Write(t *testing.T) {
	srv, got := influxServer(t, 204)
	s := newTestInflux(t, map[string]any{"url": srv.URL, "org": "home", "bucket": "mesh", "token": "tok"})
	if err := s.writePoints(context.Background(), []tsdb.Point{testPoint()}); err != nil {
		t.Fatal(err)
	}
	r := (*got)[0]
	if r.path != "/api/v2/write" || r.query != "bucket=mesh&org=home&precision=ms" || r.auth != "Token tok" {
		t.Fatalf("request: %+v", r)
	}
	if r.body != "hoplight_radio noise_floor_dbm=-112 1765360000000\n" {
		t.Fatalf("body %q", r.body)
	}
}

func TestInfluxV1BasicAuth(t *testing.T) {
	srv, got := influxServer(t, 204)
	s := newTestInflux(t, map[string]any{"url": srv.URL + "/influx", "database": "mesh", "username": "u", "password": "p"})
	if err := s.test(context.Background()); err != nil {
		t.Fatal(err)
	}
	r := (*got)[0]
	if r.path != "/influx/write" || r.query != "db=mesh&precision=ms" || r.user != "u" || r.pass != "p" || !strings.HasPrefix(r.body, "hoplight_test ok=1 ") {
		t.Fatalf("request: %+v", r)
	}
}

func TestInfluxErrorShowsAnswer(t *testing.T) {
	srv, _ := influxServer(t, 400)
	s := newTestInflux(t, map[string]any{"url": srv.URL, "bucket": "mesh"})
	err := s.writePoints(context.Background(), []tsdb.Point{testPoint()})
	if err == nil || !strings.Contains(err.Error(), "400") || !strings.Contains(err.Error(), "bad timestamp") {
		t.Fatalf("err = %v", err)
	}
}

func TestInfluxConfig(t *testing.T) {
	for _, tc := range []struct {
		cfg  string
		want string
	}{
		{`{"url":"https://i.example"}`, "set bucket"},
		{`{"url":"https://i.example","bucket":"b","database":"d"}`, "not both"},
		{`{"url":"https://i.example","bucket":"b","username":"u"}`, "takes a token"},
		{`{"url":"https://i.example","database":"d","token":"t","username":"u"}`, "not both"},
		{`{"url":"https://i.example","bucket":"b","measurements":["nope"]}`, "unknown measurement"},
		{`{"url":"ftp://i.example","bucket":"b"}`, "scheme"},
	} {
		if _, err := newInflux(json.RawMessage(tc.cfg), Policy{}); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%s: err = %v, want %q", tc.cfg, err, tc.want)
		}
	}
}

func TestPostgresConfig(t *testing.T) {
	for _, tc := range []struct {
		cfg  string
		want string
	}{
		{`{"host":"db","database":"m"}`, "required"},
		{`{"host":"db host","database":"m","user":"u"}`, "invalid host"},
		{`{"host":"a,b","database":"m","user":"u"}`, "invalid host"},
		{`{"host":"db","database":"m","user":"u","sslmode":"prefer"}`, "sslmode"},
		{`{"host":"db","database":"m","user":"u","table":"Bad-Name"}`, "lower-case"},
		{`{"host":"db","database":"m","user":"u","schema":"x\"; drop"}`, "lower-case"},
		{`{"host":"db","database":"m","user":"u","port":70000}`, "port"},
	} {
		if _, err := newPostgres(json.RawMessage(tc.cfg), Policy{}); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%s: err = %v, want %q", tc.cfg, err, tc.want)
		}
	}
	// Quotes and spaces stay inside their value.
	s, err := newPostgres(json.RawMessage(`{"host":"db.lan","database":"my db","user":"u","password":"a' sslmode=disable \\x"}`), Policy{})
	if err != nil {
		t.Fatal(err)
	}
	if s.conn.Password != `a' sslmode=disable \x` || s.conn.Database != "my db" || s.conn.TLSConfig == nil || s.conn.Port != 5432 {
		t.Fatalf("config: db=%q pw=%q tls=%v port=%d", s.conn.Database, s.conn.Password, s.conn.TLSConfig != nil, s.conn.Port)
	}
}

func TestExporterSecretsStayWithTheirDestination(t *testing.T) {
	pg := json.RawMessage(`{"host":"db.lan","database":"m","user":"u","password":"pw"}`)
	red := RedactConfig(pg)
	if strings.Contains(string(red), `"pw"`) {
		t.Fatalf("password not redacted: %s", red)
	}
	if _, err := MergeSecrets(json.RawMessage(strings.Replace(string(red), "db.lan", "evil.example", 1)), pg); !errors.Is(err, errReenter) {
		t.Fatalf("new host kept the password: %v", err)
	}
	if _, err := MergeSecrets(json.RawMessage(strings.Replace(string(red), `"user":"u"`, `"user":"other"`, 1)), pg); !errors.Is(err, errReenter) {
		t.Fatalf("new user kept the password: %v", err)
	}
	merged, err := MergeSecrets(red, pg)
	if err != nil || !strings.Contains(string(merged), `"pw"`) {
		t.Fatalf("same destination: %s %v", merged, err)
	}
	in := json.RawMessage(`{"url":"https://influx.lan:8086","bucket":"b","token":"tok"}`)
	red = RedactConfig(in)
	if strings.Contains(string(red), `"tok"`) {
		t.Fatalf("token not redacted: %s", red)
	}
	if _, err := MergeSecrets(json.RawMessage(strings.Replace(string(red), "influx.lan", "evil.example", 1)), in); !errors.Is(err, errReenter) {
		t.Fatalf("new URL kept the token: %v", err)
	}
}

// fakePoints fails until ok is set, recording what it was given.
type fakePoints struct {
	metricsCommon
	mu   sync.Mutex
	ok   bool
	got  []tsdb.Point
	hits int
}

func (f *fakePoints) close() {}
func (f *fakePoints) test(context.Context) error {
	return nil
}
func (f *fakePoints) writePoints(_ context.Context, p []tsdb.Point) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.hits++
	if !f.ok {
		return errors.New("down")
	}
	f.got = append(f.got, p...)
	return nil
}

func TestPointWorkerKeepsPointsWhileDown(t *testing.T) {
	box, err := secretbox.New(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(context.Background(), filepath.Join(t.TempDir(), "db"), box)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.DB.Close() })
	in, err := st.CreateIntegration(context.Background(), "influxdb", "x", true, json.RawMessage(`{}`))
	if err != nil {
		t.Fatal(err)
	}
	m := New(st, events.New(), slog.New(slog.NewTextHandler(io.Discard, nil)), Policy{})
	f := &fakePoints{}
	ctx, cancel := context.WithCancel(context.Background())
	w := &worker{id: in.ID, name: "x", sink: f, pts: make(chan tsdb.Point, 10), stop: cancel, done: make(chan struct{})}
	m.wg.Add(1)
	go m.workPoints(ctx, w, f)
	for range pointBatch {
		w.pts <- testPoint() // a full batch is written at once, and fails
	}
	waitFor(t, func() bool { f.mu.Lock(); defer f.mu.Unlock(); return f.hits == 1 })
	// The sink counts the attempt before the worker records its error.
	waitFor(t, func() bool {
		got, err := st.IntegrationByID(context.Background(), in.ID)
		return err == nil && got.LastError == "down"
	})
	f.mu.Lock()
	f.ok = true
	f.mu.Unlock()
	cancel() // the final flush on stop retries at once
	<-w.done
	if len(f.got) != pointBatch {
		t.Fatalf("delivered %d points, want %d", len(f.got), pointBatch)
	}
}

func waitFor(t *testing.T, cond func() bool) {
	t.Helper()
	for range 200 {
		if cond() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("condition not met")
}

// TestPostgresLive runs against a real server when HOPLIGHT_TEST_POSTGRES
// holds a postgres integration config, e.g.
// {"host":"127.0.0.1","database":"postgres","user":"postgres","password":"pw","sslmode":"disable"}.
func TestPostgresLive(t *testing.T) {
	raw := os.Getenv("HOPLIGHT_TEST_POSTGRES")
	if raw == "" {
		t.Skip("HOPLIGHT_TEST_POSTGRES not set")
	}
	s, err := newPostgres(json.RawMessage(raw), Policy{})
	if err != nil {
		t.Fatal(err)
	}
	s.conn.DialFunc = (&net.Dialer{}).DialContext // the policy refuses loopback
	defer s.close()
	ctx := context.Background()
	p := testPoint()
	p.Tags = map[string]string{"node": "abc"}
	if err := s.writePoints(ctx, []tsdb.Point{p, p}); err != nil {
		t.Fatal(err)
	}
	var n int
	var tag string
	if err := s.db.QueryRow(ctx, `SELECT count(*), max(tags->>'node') FROM `+s.table.Sanitize()+` WHERE measurement = 'radio' AND field = 'noise_floor_dbm' AND value = -112`).Scan(&n, &tag); err != nil {
		t.Fatal(err)
	}
	if n < 2 || tag != "abc" {
		t.Fatalf("rows %d tag %q", n, tag)
	}
}
