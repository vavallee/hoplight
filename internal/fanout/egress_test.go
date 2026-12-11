// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package fanout

import (
	"net/netip"
	"testing"
)

func TestEgressSpecialRanges(t *testing.T) {
	var strict Policy
	for _, a := range []string{"::1", "::7f00:1", "::a00:1", "64:ff9b:1::a00:1", "2002:a00:1::1", "fec0::1", "::ffff:0:a00:1"} {
		if strict.Permitted(netip.MustParseAddr(a)) {
			t.Errorf("%s permitted", a)
		}
	}
	open := Policy{Allow: []netip.Prefix{netip.MustParsePrefix("169.254.0.0/16"), netip.MustParsePrefix("100.64.0.0/10")}}
	for _, a := range []string{"169.254.169.254", "169.254.170.2", "169.254.170.23", "100.100.100.200"} {
		if open.Permitted(netip.MustParseAddr(a)) {
			t.Errorf("%s permitted through an allowlist", a)
		}
	}
	for _, a := range []string{"93.184.216.34", "2606:4700::1"} {
		if !strict.Permitted(netip.MustParseAddr(a)) {
			t.Errorf("%s refused", a)
		}
	}
}
