// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package store

import (
	"context"
	"errors"
	"testing"
)

func TestAtomicRollsBack(t *testing.T) {
	s := testStore(t)
	ctx := context.Background()
	boom := errors.New("boom")
	err := s.Atomic(ctx, func() error {
		if _, err := s.UpsertChannel(ctx, "a", make([]byte, 16), 1, nil); err != nil {
			return err
		}
		return boom
	})
	if !errors.Is(err, boom) {
		t.Fatalf("err = %v", err)
	}
	chs, err := s.ListChannels(ctx)
	if err != nil || len(chs) != 0 {
		t.Fatalf("channels = %v, err = %v", chs, err)
	}
}
