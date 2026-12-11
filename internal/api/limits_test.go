// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package api

import "testing"

func TestSocketCount(t *testing.T) {
	var c socketCount
	for range maxSocketsPerUser {
		if !c.acquire(1) {
			t.Fatal("refused below the limit")
		}
	}
	if c.acquire(1) || !c.acquire(2) {
		t.Fatal("limit is not per user")
	}
	c.release(1)
	if !c.acquire(1) {
		t.Fatal("slot not returned")
	}
}
