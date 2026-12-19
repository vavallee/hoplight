// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package radio

import (
	"strings"
	"testing"

	"github.com/vavallee/hoplight/internal/meshcore/protocol"
	"github.com/vavallee/hoplight/internal/meshcore/sim"
	"github.com/vavallee/hoplight/internal/store"
)

// A repeater learned after the path resolver was built must still be marked
// heard when a trace names it: the resolver is cached for resolverTTL, so
// heardRelays may not depend on it.
func TestHeardRelaysSeesRepeaterAddedAfterResolverWasBuilt(t *testing.T) {
	f := startService(t, sim.Options{Seed: 3})
	f.svc.Resolver(f.ctx) // builds and caches the resolver

	key := "c0ffee00" + strings.Repeat("0", 56)
	if _, err := f.st.UpsertRadioContact(f.ctx, store.ContactFromRadio{
		PublicKey: key, Name: "Late Relay", Type: int(protocol.AdvTypeRepeater), LastAdvert: 1,
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := f.st.DB.ExecContext(f.ctx, `UPDATE contacts SET last_seen = 1 WHERE public_key = ?`, key); err != nil {
		t.Fatal(err)
	}

	f.svc.heardRelays(f.ctx, []string{"c0ffee00"})

	if c, err := f.st.ContactByKey(f.ctx, key); err != nil || c.LastSeen <= 1 {
		t.Fatalf("relay not marked heard: %+v %v", c, err)
	}
}

// A hash shared by two repeaters marks neither.
func TestHeardRelaysSkipsAmbiguousHash(t *testing.T) {
	f := startService(t, sim.Options{Seed: 3})
	keys := []string{"d00d0001" + strings.Repeat("0", 56), "d00d0002" + strings.Repeat("0", 56)}
	for _, k := range keys {
		if _, err := f.st.UpsertRadioContact(f.ctx, store.ContactFromRadio{PublicKey: k, Name: "Twin", Type: int(protocol.AdvTypeRepeater), LastAdvert: 1}); err != nil {
			t.Fatal(err)
		}
		if _, err := f.st.DB.ExecContext(f.ctx, `UPDATE contacts SET last_seen = 1 WHERE public_key = ?`, k); err != nil {
			t.Fatal(err)
		}
	}

	f.svc.heardRelays(f.ctx, []string{"d00d"})

	for _, k := range keys {
		if c, err := f.st.ContactByKey(f.ctx, k); err != nil || c.LastSeen != 1 {
			t.Fatalf("ambiguous relay %s was marked heard: %+v %v", k[:8], c, err)
		}
	}
}

// Only repeaters and room servers relay, so a client sharing the hash is not
// counted as a second match.
func TestHeardRelaysIgnoresNonRelays(t *testing.T) {
	f := startService(t, sim.Options{Seed: 3})
	relay := "ab12cd00" + strings.Repeat("0", 56)
	client := "ab12cd01" + strings.Repeat("0", 56)
	for k, typ := range map[string]byte{relay: protocol.AdvTypeRepeater, client: 1} {
		if _, err := f.st.UpsertRadioContact(f.ctx, store.ContactFromRadio{PublicKey: k, Name: "n", Type: int(typ), LastAdvert: 1}); err != nil {
			t.Fatal(err)
		}
		if _, err := f.st.DB.ExecContext(f.ctx, `UPDATE contacts SET last_seen = 1 WHERE public_key = ?`, k); err != nil {
			t.Fatal(err)
		}
	}

	f.svc.heardRelays(f.ctx, []string{"ab12cd"})

	if c, _ := f.st.ContactByKey(f.ctx, relay); c == nil || c.LastSeen <= 1 {
		t.Fatalf("relay not marked heard: %+v", c)
	}
	if c, _ := f.st.ContactByKey(f.ctx, client); c == nil || c.LastSeen != 1 {
		t.Fatalf("client was marked heard: %+v", c)
	}
}
