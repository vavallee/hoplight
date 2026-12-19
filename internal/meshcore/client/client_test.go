// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package client

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"sync"
	"testing"
	"time"

	"github.com/vavallee/hoplight/internal/meshcore/protocol"
)

type fakeConn struct {
	in   chan []byte
	once sync.Once
}

func (f *fakeConn) ReadFrame() ([]byte, error) {
	b, ok := <-f.in
	if !ok {
		return nil, io.EOF
	}
	return b, nil
}
func (f *fakeConn) WriteFrame([]byte) error { return nil }
func (f *fakeConn) Close() error            { f.once.Do(func() { close(f.in) }); return nil }
func (f *fakeConn) Describe() string        { return "fake" }

func newTest() (*Client, *fakeConn) {
	conn := &fakeConn{in: make(chan []byte, 4)}
	return New(conn, slog.New(slog.NewTextHandler(io.Discard, nil)), nil), conn
}

func TestTimedOutCommandEndsTheSession(t *testing.T) {
	c, _ := newTest()
	if _, err := c.DoTimeout(context.Background(), []byte{0x05}, 20*time.Millisecond); !errors.Is(err, ErrTimeout) {
		t.Fatalf("err = %v", err)
	}
	// A later command must not be able to receive the first one's reply.
	if _, err := c.Do(context.Background(), []byte{0x14}); !errors.Is(err, ErrClosed) {
		t.Fatalf("err = %v, want ErrClosed", err)
	}
}

func TestCancelledCommandStillConsumesItsReply(t *testing.T) {
	c, conn := newTest()
	defer func() { _ = c.Close() }()
	ctx, cancel := context.WithCancel(context.Background())
	go func() {
		time.Sleep(20 * time.Millisecond)
		cancel()
		time.Sleep(20 * time.Millisecond)
		conn.in <- []byte{0x09, 1}
	}()
	f, err := c.Do(ctx, []byte{0x05})
	if err != nil || f[0] != 0x09 {
		t.Fatalf("f=%v err=%v", f, err)
	}
}

func TestShortErrorDuringContactDump(t *testing.T) {
	c, conn := newTest()
	defer func() { _ = c.Close() }()
	go func() {
		time.Sleep(20 * time.Millisecond)
		conn.in <- []byte{protocol.RespErr}
	}()
	var de *protocol.DeviceError
	if _, _, err := c.GetContacts(context.Background(), 0); !errors.As(err, &de) {
		t.Fatalf("err = %v", err)
	}
}

func TestRequestTimeoutIsClampedAroundTheRadiosEstimate(t *testing.T) {
	for _, c := range []struct {
		sentMS uint32
		factor float64
		want   time.Duration
	}{
		{0, 1, 4 * time.Second},
		{1000, 1, 4 * time.Second},
		{4000, 1, 6500 * time.Millisecond},
		{4000, 2, 11500 * time.Millisecond},
		{10_000_000, 1, 120 * time.Second},
	} {
		if got := requestTimeout(c.sentMS, c.factor); got != c.want {
			t.Errorf("requestTimeout(%d, %v) = %v, want %v", c.sentMS, c.factor, got, c.want)
		}
	}
}
