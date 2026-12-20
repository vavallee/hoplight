// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package store

import (
	"context"
	"database/sql"
	"path/filepath"
	"slices"
	"testing"

	"github.com/vavallee/hoplight/internal/secretbox"
)

// A trace stored before the route columns existed stays readable and reads
// back with an unknown route and no target.
func TestTraceRouteMigrationKeepsOldRows(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "old.db")
	db, err := sql.Open("sqlite", "file:"+path)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)`); err != nil {
		t.Fatal(err)
	}
	for _, v := range []string{"0001_init", "0002_paths", "0003_advert_seen"} {
		body, err := migrationFS.ReadFile("migrations/" + v + ".sql")
		if err != nil {
			t.Fatal(err)
		}
		if _, err := db.Exec(string(body)); err != nil {
			t.Fatalf("%s: %v", v, err)
		}
		if _, err := db.Exec(`INSERT INTO schema_migrations VALUES (?, 0)`, v); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := db.Exec(`INSERT INTO traces(ts, hash_size, path, ok, snrs) VALUES (1000, 1, 'c0,b0,c0', 1, '[1,2,3,4]')`); err != nil {
		t.Fatal(err)
	}
	_ = db.Close()

	box, _ := secretbox.New(make([]byte, 32))
	s, err := Open(ctx, path, box)
	if err != nil {
		t.Fatalf("open after upgrade: %v", err)
	}
	defer s.Close()
	got, err := s.ListTraces(ctx, 0, 0)
	if err != nil || len(got) != 1 {
		t.Fatalf("list: %v %v", got, err)
	}
	if r := got[0]; r.Route != RouteUnknown || r.Target != "" || len(r.Via) != 0 || !slices.Equal(r.Path, []string{"c0", "b0", "c0"}) {
		t.Errorf("old row read back as %+v", r)
	}
}

func TestTraceRouteRoundTrip(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	rec := &TraceRecord{HashSize: 1, Path: []string{"a1", "c0", "a1"}, OK: true, SNRs: []float64{1, 2, 3, 4},
		Target: "c0ffee01", Route: RouteRemote, Via: []string{"a1"}}
	if _, err := s.InsertTrace(ctx, rec); err != nil {
		t.Fatal(err)
	}
	if _, err := s.InsertTrace(ctx, &TraceRecord{HashSize: 1, Path: []string{"c0"}}); err != nil {
		t.Fatal(err)
	}
	for name, list := range map[string]func() ([]TraceRecord, error){
		"ListTraces":  func() ([]TraceRecord, error) { return s.ListTraces(ctx, 0, 0) },
		"TracesSince": func() ([]TraceRecord, error) { return s.TracesSince(ctx, 0, 0) },
	} {
		all, err := list()
		if err != nil || len(all) != 2 {
			t.Fatalf("%s: %v %v", name, all, err)
		}
		var withRoute, bare TraceRecord
		for _, r := range all {
			if r.Route == RouteRemote {
				withRoute = r
			} else {
				bare = r
			}
		}
		if withRoute.Target != "c0ffee01" || !slices.Equal(withRoute.Via, []string{"a1"}) {
			t.Errorf("%s: route record %+v", name, withRoute)
		}
		if bare.Route != RouteUnknown {
			t.Errorf("%s: record stored without a route reads %q, want unknown", name, bare.Route)
		}
	}
}
