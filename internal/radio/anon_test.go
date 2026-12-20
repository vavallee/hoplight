// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package radio

import (
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/vavallee/hoplight/internal/meshcore/protocol"
	"github.com/vavallee/hoplight/internal/meshcore/sim"
)

func TestAnonymousRequests(t *testing.T) {
	f := startService(t, sim.Options{Seed: 3, HopDelay: time.Millisecond})
	ctx := f.ctx
	rep := f.node(t, func(n sim.NodeInfo) bool {
		return n.Stored && n.Type == protocol.AdvTypeRepeater && n.Reachable && n.Hops >= 1
	})
	key := keyHex(rep)

	t.Run("refused without a known direct path", func(t *testing.T) {
		_, err := f.svc.AnonOwner(ctx, key)
		var inv *ErrInvalid
		if !errors.As(err, &inv) || !strings.Contains(inv.Msg, "direct path") {
			t.Fatalf("got %v, want an ErrInvalid about the direct path", err)
		}
	})

	// A login floods, and the answer teaches the radio the path.
	if _, err := f.svc.Login(ctx, key, "password", false, false); err != nil {
		t.Fatal(err)
	}

	t.Run("owner", func(t *testing.T) {
		o, err := f.svc.AnonOwner(ctx, key)
		if err != nil || o.Name != rep.Name || o.Owner == "" || o.ServerTime == 0 {
			t.Fatalf("owner %+v %v", o, err)
		}
	})
	t.Run("regions", func(t *testing.T) {
		r, err := f.svc.AnonRegions(ctx, key)
		if err != nil || !r.Wildcard || len(r.Regions) == 0 {
			t.Fatalf("regions %+v %v", r, err)
		}
	})
	t.Run("basic", func(t *testing.T) {
		b, err := f.svc.AnonBasic(ctx, key)
		if err != nil || b.ServerTime == 0 || b.Disabled {
			t.Fatalf("basic %+v %v", b, err)
		}
	})
	t.Run("a reset path is refused again", func(t *testing.T) {
		if err := f.svc.ResetPath(ctx, key); err != nil {
			t.Fatal(err)
		}
		var inv *ErrInvalid
		if _, err := f.svc.AnonBasic(ctx, key); !errors.As(err, &inv) {
			t.Fatalf("got %v, want ErrInvalid", err)
		}
	})
	t.Run("only repeaters", func(t *testing.T) {
		chat := f.node(t, func(n sim.NodeInfo) bool { return n.Stored && n.Type == protocol.AdvTypeChat })
		var inv *ErrInvalid
		if _, err := f.svc.AnonOwner(ctx, keyHex(chat)); !errors.As(err, &inv) || !strings.Contains(inv.Msg, "repeater") {
			t.Fatalf("got %v, want ErrInvalid naming repeaters", err)
		}
	})
	t.Run("unknown contact and bad key", func(t *testing.T) {
		var inv *ErrInvalid
		if _, err := f.svc.AnonOwner(ctx, strings.Repeat("ab", 32)); !errors.As(err, &inv) {
			t.Fatalf("unknown contact: %v", err)
		}
		if _, err := f.svc.AnonOwner(ctx, "zz"); !errors.As(err, &inv) {
			t.Fatalf("bad key: %v", err)
		}
	})
	t.Run("a fifth request in the window gets an explanation", func(t *testing.T) {
		// A login put the path back after the reset above; the repeater has
		// answered 3 so far (owner, regions, basic), the fourth is answered too.
		if _, err := f.svc.Login(ctx, key, "password", false, false); err != nil {
			t.Fatal(err)
		}
		if _, err := f.svc.AnonBasic(ctx, key); err != nil {
			t.Fatalf("fourth request: %v", err)
		}
		_, err := f.svc.AnonBasic(ctx, key)
		if !errors.Is(err, ErrNoResponse) {
			t.Fatalf("got %v, want a no-response error (HTTP 504)", err)
		}
		for _, want := range []string{"4 anonymous requests every 3 minutes", "all users", "wait"} {
			if !strings.Contains(err.Error(), want) {
				t.Errorf("error %q does not mention %q", err, want)
			}
		}
		if strings.Contains(err.Error(), "password") {
			t.Errorf("error %q mentions passwords", err)
		}
	})
}
