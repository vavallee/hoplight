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

func TestAllowedRepeatFreq(t *testing.T) {
	f := startService(t, sim.Options{Seed: 3})
	got, err := f.svc.AllowedRepeatFreq(f.ctx)
	if err != nil {
		t.Fatal(err)
	}
	want := []protocol.FreqRange{{LowKHz: 902000, HighKHz: 928000}, {LowKHz: 869400, HighKHz: 869650}}
	if len(got) != len(want) || got[0] != want[0] || got[1] != want[1] {
		t.Fatalf("allowed ranges %v, want %v", got, want)
	}
}

func TestClientRepeatCheckedAgainstAllowedRanges(t *testing.T) {
	f := startService(t, sim.Options{Seed: 3})
	yes := true
	outside := uint32(433000)

	err := f.svc.ApplyConfig(f.ctx, Config{FreqKHz: &outside, ClientRepeat: &yes})
	var inv *ErrInvalid
	if !errors.As(err, &inv) {
		t.Fatalf("repeat outside the allowed ranges: got %v, want ErrInvalid", err)
	}
	for _, want := range []string{"433.000", "902.000-928.000", "869.400-869.650"} {
		if !strings.Contains(inv.Msg, want) {
			t.Errorf("message %q does not mention %q", inv.Msg, want)
		}
	}
	if f.svc.State().Self.FreqKHz == outside {
		t.Fatal("the frequency was changed despite the refusal")
	}

	// Repeat off is not restricted: the same frequency is accepted.
	no := false
	if err := f.svc.ApplyConfig(f.ctx, Config{FreqKHz: &outside, ClientRepeat: &no}); err != nil {
		t.Fatalf("repeat off at %d kHz: %v", outside, err)
	}
	// Turning repeat on while the current frequency is outside the ranges is
	// refused too, with no frequency in the request.
	err = f.svc.ApplyConfig(f.ctx, Config{ClientRepeat: &yes})
	if !errors.As(err, &inv) {
		t.Fatalf("repeat on at the current out-of-range frequency: got %v, want ErrInvalid", err)
	}
	inside := uint32(910525)
	if err := f.svc.ApplyConfig(f.ctx, Config{FreqKHz: &inside, ClientRepeat: &yes}); err != nil {
		t.Fatalf("repeat inside the allowed range: %v", err)
	}
	if d := f.svc.State().Device; d == nil || !d.ClientRepeat {
		t.Fatal("client repeat not enabled")
	}
}

func fp(v float64) *float64 { return &v }
func bp(v byte) *byte       { return &v }
func sp(v string) *string   { return &v }

func TestSetAdvanced(t *testing.T) {
	f := startService(t, sim.Options{Seed: 3})
	ctx := f.ctx

	t.Run("tuning", func(t *testing.T) {
		if err := f.svc.SetAdvanced(ctx, AdvancedConfig{RxDelayBase: fp(1.5), AirtimeFactor: fp(2.25)}); err != nil {
			t.Fatal(err)
		}
		adv, err := f.svc.Advanced(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if tp, ok := adv["tuning"].(*protocol.TuningParams); !ok || tp.RxDelayBase != 1.5 || tp.AirtimeFactor != 2.25 {
			t.Fatalf("tuning %+v", adv["tuning"])
		}
		// One value alone leaves the other as it was.
		if err := f.svc.SetAdvanced(ctx, AdvancedConfig{RxDelayBase: fp(0)}); err != nil {
			t.Fatal(err)
		}
		adv, _ = f.svc.Advanced(ctx)
		if tp := adv["tuning"].(*protocol.TuningParams); tp.RxDelayBase != 0 || tp.AirtimeFactor != 2.25 {
			t.Fatalf("tuning after a partial update %+v", tp)
		}
	})

	t.Run("autoadd keeps the other field", func(t *testing.T) {
		if err := f.svc.SetAdvanced(ctx, AdvancedConfig{AutoaddMaxHops: bp(5), AutoaddConfig: bp(0x06)}); err != nil {
			t.Fatal(err)
		}
		if err := f.svc.SetAdvanced(ctx, AdvancedConfig{AutoaddConfig: bp(0x1F)}); err != nil {
			t.Fatal(err)
		}
		adv, _ := f.svc.Advanced(ctx)
		if a := adv["autoadd"].(protocol.AutoaddConfig); a.Config != 0x1F || a.MaxHops != 5 {
			t.Fatalf("autoadd %+v", a)
		}
		if err := f.svc.SetAdvanced(ctx, AdvancedConfig{AutoaddMaxHops: bp(0)}); err != nil {
			t.Fatal(err)
		}
		adv, _ = f.svc.Advanced(ctx)
		if a := adv["autoadd"].(protocol.AutoaddConfig); a.Config != 0x1F || a.MaxHops != 0 {
			t.Fatalf("autoadd %+v", a)
		}
	})

	t.Run("default flood scope", func(t *testing.T) {
		if err := f.svc.SetAdvanced(ctx, AdvancedConfig{DefaultFloodScope: sp(" #pinehill ")}); err != nil {
			t.Fatal(err)
		}
		adv, _ := f.svc.Advanced(ctx)
		if adv["default_flood_scope"] != "#pinehill" {
			t.Fatalf("scope %q", adv["default_flood_scope"])
		}
		if err := f.svc.SetAdvanced(ctx, AdvancedConfig{DefaultFloodScope: sp("")}); err != nil {
			t.Fatal(err)
		}
		adv, _ = f.svc.Advanced(ctx)
		if adv["default_flood_scope"] != "" {
			t.Fatalf("scope not cleared: %q", adv["default_flood_scope"])
		}
	})

	t.Run("invalid values are refused before sending", func(t *testing.T) {
		for name, c := range map[string]AdvancedConfig{
			"empty":                 {},
			"negative rx delay":     {RxDelayBase: fp(-1)},
			"huge rx delay":         {RxDelayBase: fp(1001)},
			"negative airtime":      {AirtimeFactor: fp(-0.5)},
			"unknown autoadd bits":  {AutoaddConfig: bp(0x20)},
			"too many autoadd hops": {AutoaddMaxHops: bp(65)},
			"scope too long":        {DefaultFloodScope: sp(strings.Repeat("a", 31))},
			"scope with NUL":        {DefaultFloodScope: sp("a\x00b")},
		} {
			var inv *ErrInvalid
			if err := f.svc.SetAdvanced(ctx, c); !errors.As(err, &inv) {
				t.Errorf("%s: got %v, want ErrInvalid", name, err)
			}
		}
		adv, _ := f.svc.Advanced(ctx)
		if tp := adv["tuning"].(*protocol.TuningParams); tp.RxDelayBase != 0 || tp.AirtimeFactor != 2.25 {
			t.Fatalf("a refused request changed the tuning: %+v", tp)
		}
	})
}

func TestAdvertPath(t *testing.T) {
	f := startService(t, sim.Options{Seed: 3, Traffic: true, TrafficInterval: 10 * time.Millisecond, HopDelay: time.Millisecond})
	if _, err := f.svc.AdvertPath(f.ctx, "zz"); err == nil {
		t.Fatal("a malformed key was accepted")
	}
	unknown := strings.Repeat("ab", 32)
	if _, err := f.svc.AdvertPath(f.ctx, unknown); !errors.Is(err, ErrNoAdvertPath) {
		t.Fatalf("unknown key: got %v, want ErrNoAdvertPath", err)
	}
	var found *protocol.AdvertPath
	eventually(t, 5*time.Second, "an advert path for a simulated node", func() bool {
		for _, n := range f.sim.Nodes() {
			if p, err := f.svc.AdvertPath(f.ctx, keyHex(n)); err == nil {
				found = p
				return true
			}
		}
		return false
	})
	if found.RecvTS == 0 {
		t.Fatalf("advert path without a receive time: %+v", found)
	}
}

func TestSetAdvancedScopeClearingIsExplicit(t *testing.T) {
	f := startService(t, sim.Options{Seed: 3})
	if err := f.svc.SetAdvanced(f.ctx, AdvancedConfig{DefaultFloodScope: sp("#pinehill")}); err != nil {
		t.Fatal(err)
	}
	var inv *ErrInvalid
	if err := f.svc.SetAdvanced(f.ctx, AdvancedConfig{DefaultFloodScope: sp("   ")}); !errors.As(err, &inv) {
		t.Fatalf("whitespace-only scope: got %v, want ErrInvalid", err)
	}
	adv, _ := f.svc.Advanced(f.ctx)
	if adv["default_flood_scope"] != "#pinehill" {
		t.Fatalf("a refused request changed the scope: %q", adv["default_flood_scope"])
	}
}

func TestPartialFailureNote(t *testing.T) {
	err := partialFailure(errors.New("boom"), []string{"tuning", "auto-add"})
	if !strings.Contains(err.Error(), "boom") || !strings.Contains(err.Error(), "already applied: tuning, auto-add") {
		t.Fatalf("got %q", err)
	}
	if err := partialFailure(errors.New("boom"), nil); err.Error() != "boom" {
		t.Fatalf("nothing applied should leave the error alone, got %q", err)
	}
	var de *protocol.DeviceError
	base := &protocol.DeviceError{Code: protocol.ErrIllegalArg}
	if !errors.As(partialFailure(base, []string{"tuning"}), &de) {
		t.Fatal("the wrapped error must stay matchable")
	}
}
