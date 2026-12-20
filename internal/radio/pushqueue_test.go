// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package radio

import (
	"bytes"
	"io"
	"log/slog"
	"slices"
	"testing"

	"github.com/vavallee/hoplight/internal/meshcore/protocol"
)

func TestPushQueueKeepsMsgWaitingWhenFull(t *testing.T) {
	q := newPushQueue(2, slog.New(slog.NewTextHandler(io.Discard, nil)))
	q.offer([]byte{protocol.PushLogRxData, 1})
	q.offer([]byte{protocol.PushLogRxData, 2})
	q.offer([]byte{protocol.PushLogRxData, 3}) // dropped: queue is full
	q.offer([]byte{protocol.PushMsgWaiting})   // evicts the oldest LOG_RX
	q.offer([]byte{protocol.PushMsgWaiting})   // evicts the other LOG_RX
	q.offer([]byte{protocol.PushMsgWaiting})   // only MSG_WAITING is queued, and a pending drain covers this one

	var got [][]byte
	for {
		f, ok := q.tryNext()
		if !ok {
			break
		}
		got = append(got, f)
	}
	want := [][]byte{{protocol.PushMsgWaiting}, {protocol.PushMsgWaiting}}
	if !slices.EqualFunc(got, want, bytes.Equal) {
		t.Fatalf("got %x want %x", got, want)
	}
}

func TestPushQueueServesReplyPushesBeforePacketBacklog(t *testing.T) {
	q := newPushQueue(4, slog.New(slog.NewTextHandler(io.Discard, nil)))
	for i := range 4 {
		q.offer([]byte{protocol.PushLogRxData, byte(i)})
	}
	q.offer([]byte{protocol.PushControlData, 9})
	q.offer([]byte{protocol.PushTraceData, 8})

	for _, want := range []byte{protocol.PushControlData, protocol.PushTraceData, protocol.PushLogRxData} {
		f, ok := q.tryNext()
		if !ok || f[0] != want {
			t.Fatalf("got %x (ok=%v), want a push with code 0x%02x", f, ok, want)
		}
	}
}
