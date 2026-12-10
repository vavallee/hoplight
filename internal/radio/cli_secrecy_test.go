// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package radio

import (
	"context"
	"io"
	"log/slog"
	"path/filepath"
	"testing"

	"github.com/vavallee/hoplight/internal/config"
	"github.com/vavallee/hoplight/internal/events"
	"github.com/vavallee/hoplight/internal/meshcore/protocol"
	"github.com/vavallee/hoplight/internal/secretbox"
	"github.com/vavallee/hoplight/internal/store"
)

// A late or unsolicited CLI reply must reach repeater admins only and must
// never become a message every role can read.
func TestUnmatchedCLIReplyIsNotStored(t *testing.T) {
	ctx := context.Background()
	box, err := secretbox.New(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(ctx, filepath.Join(t.TempDir(), "t.db"), box)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = st.Close() }()
	bus := events.New()
	sub := bus.Subscribe(8, nil)
	defer sub.Close()
	s := New(config.RadioConfig{}, st, bus, slog.New(slog.NewTextHandler(io.Discard, nil)), nil)

	s.ingestDM(ctx, &protocol.ContactMsg{SenderPrefix: []byte{1, 2, 3, 4, 5, 6}, TxtType: protocol.TxtCLIData, SenderTS: 1, Text: "password now: hunter2"})

	msgs, err := st.ListMessages(ctx, store.MessageFilter{})
	if err != nil || len(msgs) != 0 {
		t.Fatalf("stored %d messages (err %v)", len(msgs), err)
	}
	for len(sub.C) > 0 {
		if e := <-sub.C; e.Perm != "repeater:admin" {
			t.Fatalf("event %s published with permission %q", e.Type, e.Perm)
		}
	}
}
