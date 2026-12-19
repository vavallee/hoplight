// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package radio

import (
	"fmt"
	"testing"
	"time"

	"github.com/vavallee/hoplight/internal/meshcore/sim"
)

// The repeater echo of our own channel message can reach the receive loop
// before SendChannel has stored the outgoing row. The returned message must
// still be the outgoing one, and the echo must count as a heard copy of it.
func TestSendChannelReturnsOutgoingRowWhenEchoIsImmediate(t *testing.T) {
	f := startService(t, sim.Options{Seed: 3, HopDelay: time.Nanosecond})
	pub, err := f.st.ChannelByRadioIndex(f.ctx, 0)
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 60; i++ {
		text := fmt.Sprintf("echo race %d", i)
		m, err := f.svc.SendChannel(f.ctx, pub.ID, text, 1)
		if err != nil {
			t.Fatal(err)
		}
		if m.Direction != "out" || m.Status != "sent" || m.Text != text {
			t.Fatalf("send %d returned %+v", i, m)
		}
		id := m.ID
		eventually(t, 5*time.Second, "echo counted as a heard copy", func() bool {
			got, err := f.st.MessageByID(f.ctx, id)
			return err == nil && got.Direction == "out" && got.HeardCount >= 2
		})
	}
}

// A send the radio rejects leaves the message in the history marked failed, so
// the user can see it did not go out.
func TestSendChannelMarksMessageFailedWhenRadioRejectsIt(t *testing.T) {
	f := startService(t, sim.Options{Seed: 3, HopDelay: time.Millisecond})
	pub, err := f.st.ChannelByRadioIndex(f.ctx, 0)
	if err != nil {
		t.Fatal(err)
	}
	// Slot 7 is empty on the simulated radio, which answers "not found".
	if _, err := f.st.DB.ExecContext(f.ctx, `UPDATE channels SET radio_index = 7 WHERE id = ?`, pub.ID); err != nil {
		t.Fatal(err)
	}

	if m, err := f.svc.SendChannel(f.ctx, pub.ID, "never sent", 1); err == nil {
		t.Fatalf("send to an empty slot succeeded: %+v", m)
	}

	var status, direction string
	if err := f.st.DB.QueryRowContext(f.ctx, `SELECT status, direction FROM messages WHERE kind = 'channel' AND text = 'never sent'`).Scan(&status, &direction); err != nil {
		t.Fatalf("failed message not stored: %v", err)
	}
	if status != "failed" || direction != "out" {
		t.Fatalf("stored as %s/%s, want out/failed", direction, status)
	}
}
