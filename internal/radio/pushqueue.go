// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package radio

import (
	"context"
	"fmt"
	"log/slog"
	"sync"

	"github.com/vavallee/hoplight/internal/meshcore/protocol"
)

// pushQueue buffers unsolicited radio pushes between the client's read loop
// and the push worker. The read loop must never block, so the queue is
// bounded and drops a push when it is full, with one exception: MSG_WAITING
// is the only signal that the radio holds queued messages, and the radio does
// not repeat it, so a dropped one leaves those messages unread until another
// message arrives. When the queue is full, an arriving MSG_WAITING evicts the
// oldest other push instead of being dropped. Order is kept: the RX log push
// for a message precedes its MSG_WAITING, and the worker must see them in
// that order so the message is stored with its path and signal data.
//
// Pushes that answer a request in flight (discover and trace results) wait in
// a second queue that the worker serves first. Ingesting a packet takes
// several store writes, and behind a backlog of packet pushes a reply would
// reach its caller after the caller's window had closed.
type pushQueue struct {
	log  *slog.Logger
	size int

	mu      sync.Mutex
	bulk    [][]byte
	replies [][]byte

	wake chan struct{}
}

func newPushQueue(size int, log *slog.Logger) *pushQueue {
	return &pushQueue{log: log, size: size, wake: make(chan struct{}, 1)}
}

func isReplyPush(code byte) bool {
	return code == protocol.PushControlData || code == protocol.PushTraceData
}

// offer queues a push without blocking.
func (q *pushQueue) offer(f []byte) {
	q.mu.Lock()
	q.add(f)
	q.mu.Unlock()
	select {
	case q.wake <- struct{}{}:
	default:
	}
}

// add is offer with q.mu held.
func (q *pushQueue) add(f []byte) {
	if isReplyPush(f[0]) {
		if len(q.replies) >= q.size {
			q.drop(f)
			return
		}
		q.replies = append(q.replies, f)
		return
	}
	if len(q.bulk) >= q.size {
		if f[0] != protocol.PushMsgWaiting {
			q.drop(f)
			return
		}
		i := 0
		for i < len(q.bulk) && q.bulk[i][0] == protocol.PushMsgWaiting {
			i++
		}
		if i == len(q.bulk) { // nothing but MSG_WAITING queued: one drain covers this one
			return
		}
		q.drop(q.bulk[i])
		q.bulk = append(q.bulk[:i], q.bulk[i+1:]...)
	}
	q.bulk = append(q.bulk, f)
}

func (q *pushQueue) drop(f []byte) {
	q.log.Warn("push queue full; dropping push", "code", fmt.Sprintf("0x%02x", f[0]))
}

// next blocks for the next push: replies first, then packet pushes in order.
func (q *pushQueue) next(ctx context.Context) ([]byte, bool) {
	for {
		if f, ok := q.tryNext(); ok {
			return f, true
		}
		select {
		case <-ctx.Done():
			return nil, false
		case <-q.wake:
		}
	}
}

// tryNext is next without blocking.
func (q *pushQueue) tryNext() ([]byte, bool) {
	q.mu.Lock()
	defer q.mu.Unlock()
	switch {
	case len(q.replies) > 0:
		f := q.replies[0]
		q.replies = q.replies[1:]
		return f, true
	case len(q.bulk) > 0:
		f := q.bulk[0]
		q.bulk = q.bulk[1:]
		return f, true
	}
	return nil, false
}
