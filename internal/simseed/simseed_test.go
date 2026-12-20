// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package simseed

import (
	"context"
	"path/filepath"
	"testing"
	"time"

	"github.com/vavallee/hoplight/internal/meshcore/sim"
	"github.com/vavallee/hoplight/internal/secretbox"
	"github.com/vavallee/hoplight/internal/store"
)

// Seeded traces and neighbour tables carry the spreading factor, as live ones do.
func TestSeededHistoryHasSpreadingFactor(t *testing.T) {
	ctx := context.Background()
	box, _ := secretbox.New(make([]byte, 32))
	st, err := store.Open(ctx, filepath.Join(t.TempDir(), "t.db"), box)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	r := sim.New(sim.Options{Seed: 42, Scenarios: true})
	seeded, err := Seed(ctx, st, r, 48*time.Hour, time.Now())
	if err != nil || !seeded {
		t.Fatalf("seeded %v %v", seeded, err)
	}
	trs, err := st.ListTraces(ctx, 1000, 0)
	if err != nil || len(trs) == 0 {
		t.Fatalf("traces %d %v", len(trs), err)
	}
	for _, tr := range trs {
		if tr.SF == nil || *tr.SF != simSF {
			t.Fatalf("trace without sf: %+v", tr)
		}
	}
	var n, withSF int
	if err := st.DB.QueryRowContext(ctx, `SELECT COUNT(*), COUNT(sf) FROM neighbors`).Scan(&n, &withSF); err != nil || n == 0 || n != withSF {
		t.Fatalf("neighbours %d with sf %d %v", n, withSF, err)
	}
}
