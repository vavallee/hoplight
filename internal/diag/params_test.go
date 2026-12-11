// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package diag

import "testing"

func TestRepeatTraceRejectsHashSize(t *testing.T) {
	m := &Manager{}
	for _, n := range []int{-1, 3, 9} {
		if _, err := m.StartRepeatTrace(RepeatTraceParams{Hops: []string{"aabbccdd"}, HashSize: n}, nil); err == nil {
			t.Errorf("hash size %d accepted", n)
		}
	}
}
