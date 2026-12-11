// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

// Package client runs a session with a MeshCore companion radio over a
// transport.Conn: it serialises commands (the firmware answers strictly in
// order and replies carry no correlation id), routes unsolicited pushes, and
// enforces the firmware's one-outstanding-mesh-request rule.
package client

import (
	"context"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	"runtime/debug"
	"sync"
	"time"

	"github.com/vavallee/hoplight/internal/meshcore/protocol"
	"github.com/vavallee/hoplight/internal/meshcore/transport"
)

// DefaultTimeout bounds a plain command round trip.
const DefaultTimeout = 10 * time.Second

// ErrClosed is returned once the session has ended.
var ErrClosed = errors.New("radio session closed")

// ErrTimeout is returned when the radio or the mesh did not answer in time.
var ErrTimeout = errors.New("timed out waiting for the radio")

// ErrNoReply is returned when a mesh request got no answer from the remote
// node within the firmware-suggested timeout.
var ErrNoReply = errors.New("no reply from the remote node")

// PushHandler receives every push frame (code >= 0x80), in arrival order.
type PushHandler func(frame []byte)

// Client is one radio session. Create with New; it ends when the
// connection fails or Close is called.
type Client struct {
	conn   transport.Conn
	log    *slog.Logger
	onPush PushHandler

	cmdMu sync.Mutex // one command (write + reply) at a time
	reqMu sync.Mutex // one mesh request (login/status/binary/...) at a time

	replies  chan []byte
	contacts chan []byte // CONTACTS_START/CONTACT/END_OF_CONTACTS during a dump
	inDump   bool
	dumpMu   sync.Mutex

	wmu     sync.Mutex
	waiters map[int]*waiter
	nextW   int

	done    chan struct{}
	err     error
	errOnce sync.Once

	lastRx time.Time
	rxMu   sync.Mutex
}

type waiter struct {
	match func([]byte) bool
	ch    chan []byte
}

// New starts the read loop on conn.
func New(conn transport.Conn, log *slog.Logger, onPush PushHandler) *Client {
	c := &Client{
		conn: conn, log: log, onPush: onPush,
		replies:  make(chan []byte, 4),
		contacts: make(chan []byte, 64),
		waiters:  map[int]*waiter{},
		done:     make(chan struct{}),
		lastRx:   time.Now(),
	}
	go c.readLoop()
	return c
}

// Done is closed when the session ends.
func (c *Client) Done() <-chan struct{} { return c.done }

// Err returns why the session ended.
func (c *Client) Err() error {
	select {
	case <-c.done:
		return c.err
	default:
		return nil
	}
}

// Close ends the session.
func (c *Client) Close() error {
	c.fail(ErrClosed)
	return nil
}

// LastRx returns when a frame was last received.
func (c *Client) LastRx() time.Time {
	c.rxMu.Lock()
	defer c.rxMu.Unlock()
	return c.lastRx
}

func (c *Client) fail(err error) {
	c.errOnce.Do(func() {
		c.err = err
		_ = c.conn.Close()
		close(c.done)
	})
}

func (c *Client) readLoop() {
	for {
		f, err := c.conn.ReadFrame()
		if err != nil {
			c.fail(fmt.Errorf("read: %w", err))
			return
		}
		c.rxMu.Lock()
		c.lastRx = time.Now()
		c.rxMu.Unlock()
		code := f[0]
		if protocol.IsPush(code) {
			c.dispatchPush(f)
			continue
		}
		c.dumpMu.Lock()
		dump := c.inDump
		c.dumpMu.Unlock()
		if dump && (code == protocol.RespContactsStart || code == protocol.RespContact || code == protocol.RespEndOfContacts) {
			select {
			case c.contacts <- f:
			case <-c.done:
				return
			}
			continue
		}
		select {
		case c.replies <- f:
		default:
			c.log.Warn("dropping unsolicited radio reply", "code", fmt.Sprintf("0x%02x", code))
		}
	}
}

// dispatchPush hands a push to its waiters. The bytes come from over the air,
// so a parser panic drops the frame instead of ending the process.
func (c *Client) dispatchPush(f []byte) {
	defer func() {
		if v := recover(); v != nil {
			c.log.Error("panic handling radio push", "panic", v, "frame", hex.EncodeToString(f), "stack", string(debug.Stack()))
		}
	}()
	c.wmu.Lock()
	defer c.wmu.Unlock()
	for id, w := range c.waiters {
		if w.match(f) {
			select {
			case w.ch <- f:
			default:
			}
			delete(c.waiters, id)
		}
	}
	if c.onPush != nil {
		c.onPush(f)
	}
}

// addWaiter registers interest in a push before the triggering command is
// written, so a fast reply cannot be missed.
func (c *Client) addWaiter(match func([]byte) bool) (int, chan []byte) {
	c.wmu.Lock()
	defer c.wmu.Unlock()
	c.nextW++
	ch := make(chan []byte, 1)
	c.waiters[c.nextW] = &waiter{match: match, ch: ch}
	return c.nextW, ch
}

func (c *Client) removeWaiter(id int) {
	c.wmu.Lock()
	delete(c.waiters, id)
	c.wmu.Unlock()
}

// Do writes one command and waits for its reply frame. A RespErr reply is
// returned as *protocol.DeviceError.
func (c *Client) Do(ctx context.Context, frame []byte) ([]byte, error) {
	return c.DoTimeout(ctx, frame, DefaultTimeout)
}

// DoTimeout is Do with an explicit timeout.
func (c *Client) DoTimeout(ctx context.Context, frame []byte, timeout time.Duration) ([]byte, error) {
	c.cmdMu.Lock()
	defer c.cmdMu.Unlock()
	return c.doLocked(ctx, frame, timeout)
}

func (c *Client) doLocked(ctx context.Context, frame []byte, timeout time.Duration) ([]byte, error) {
	select {
	case <-c.done:
		return nil, ErrClosed
	default:
	}
	// Discard any stale reply left by a previous command that timed out.
	for {
		select {
		case f := <-c.replies:
			c.log.Debug("discarding stale reply", "code", f[0])
			continue
		default:
		}
		break
	}
	if ctx.Err() != nil {
		return nil, ctx.Err()
	}
	if err := c.write(frame); err != nil {
		return nil, err
	}
	// Replies carry no request id, so once a command is on the wire its reply
	// has to be consumed before another is sent: a cancelled caller still
	// waits, and a radio that never answers ends the session.
	t := time.NewTimer(timeout)
	defer t.Stop()
	select {
	case f := <-c.replies:
		if f[0] == protocol.RespErr {
			code := byte(0)
			if len(f) > 1 {
				code = f[1]
			}
			return nil, &protocol.DeviceError{Code: code}
		}
		return f, nil
	case <-t.C:
		err := fmt.Errorf("command 0x%02x: %w", frame[0], ErrTimeout)
		c.fail(err)
		return nil, err
	case <-c.done:
		return nil, ErrClosed
	}
}

// Send writes a command that has no reply (reboot).
func (c *Client) Send(frame []byte) error {
	c.cmdMu.Lock()
	defer c.cmdMu.Unlock()
	return c.conn.WriteFrame(frame)
}

// write sends a command frame. A failed write ends the session, except for an
// oversized frame, which is refused before any byte is sent.
func (c *Client) write(frame []byte) error {
	err := c.conn.WriteFrame(frame)
	if err != nil && !errors.Is(err, transport.ErrFrameTooLarge) {
		c.fail(fmt.Errorf("write: %w", err))
	}
	return err
}

// Expect checks a reply's code.
func Expect(f []byte, code byte) error {
	if len(f) == 0 || f[0] != code {
		got := -1
		if len(f) > 0 {
			got = int(f[0])
		}
		return fmt.Errorf("unexpected reply code %d (want %d)", got, code)
	}
	return nil
}

// GetContacts runs a contact dump. since=0 returns all contacts. It returns
// the contacts and the END_OF_CONTACTS lastmod watermark.
func (c *Client) GetContacts(ctx context.Context, since uint32) ([]*protocol.Contact, uint32, error) {
	c.cmdMu.Lock()
	defer c.cmdMu.Unlock()
	for len(c.contacts) > 0 {
		<-c.contacts
	}
	c.dumpMu.Lock()
	c.inDump = true
	c.dumpMu.Unlock()
	defer func() {
		c.dumpMu.Lock()
		c.inDump = false
		c.dumpMu.Unlock()
	}()
	if ctx.Err() != nil {
		return nil, 0, ctx.Err()
	}
	if err := c.write(protocol.GetContacts(since)); err != nil {
		return nil, 0, err
	}
	var out []*protocol.Contact
	// Inactivity timeout: re-armed on every frame (dumps of hundreds of
	// contacts are paced by the radio loop).
	idle := time.NewTimer(8 * time.Second)
	defer idle.Stop()
	for {
		select {
		case f := <-c.contacts:
			if !idle.Stop() {
				select {
				case <-idle.C:
				default:
				}
			}
			idle.Reset(8 * time.Second)
			switch f[0] {
			case protocol.RespContactsStart:
			case protocol.RespContact:
				ct, err := protocol.ParseContact(f)
				if err != nil {
					c.log.Warn("bad contact frame", "err", err)
					continue
				}
				out = append(out, ct)
			case protocol.RespEndOfContacts:
				var wm uint32
				if len(f) >= 5 {
					wm = uint32(f[1]) | uint32(f[2])<<8 | uint32(f[3])<<16 | uint32(f[4])<<24
				}
				return out, wm, nil
			}
		case f := <-c.replies:
			if f[0] == protocol.RespErr {
				code := byte(0)
				if len(f) > 1 {
					code = f[1]
				}
				return nil, 0, &protocol.DeviceError{Code: code}
			}
		case <-idle.C:
			err := fmt.Errorf("contact dump: %w", ErrTimeout)
			c.fail(err)
			return out, 0, err
		case <-c.done:
			return nil, 0, ErrClosed
		}
	}
}

// requestTimeout pads the firmware's one-way estimate the way reference
// clients do (x1.25 + 1.5 s), with a floor.
func requestTimeout(sentMS uint32, factor float64) time.Duration {
	d := time.Duration(float64(sentMS)*1.25*factor)*time.Millisecond + 1500*time.Millisecond
	if d < 4*time.Second {
		d = 4 * time.Second
	}
	if d > 120*time.Second {
		d = 120 * time.Second
	}
	return d
}

// MeshRequest sends a command that triggers a remote request and waits for
// the push accepted by match. match receives every push and the SENT reply
// (so it can bind to the request tag). Requests are serialised because the
// firmware tracks only one outstanding request.
func (c *Client) MeshRequest(ctx context.Context, frame []byte, match func(sent *protocol.Sent, push []byte) bool, factor float64) ([]byte, *protocol.Sent, error) {
	c.reqMu.Lock()
	defer c.reqMu.Unlock()
	return c.meshRequestLocked(ctx, frame, match, factor)
}

func (c *Client) meshRequestLocked(ctx context.Context, frame []byte, match func(sent *protocol.Sent, push []byte) bool, factor float64) ([]byte, *protocol.Sent, error) {
	var sentMu sync.Mutex
	var sent *protocol.Sent
	var early [][]byte
	id, ch := c.addWaiter(func(f []byte) bool {
		sentMu.Lock()
		defer sentMu.Unlock()
		if sent == nil {
			// Reply raced ahead of SENT: buffer it, decide later.
			if len(early) < 8 {
				early = append(early, f)
			}
			return false
		}
		return match(sent, f)
	})
	defer c.removeWaiter(id)

	reply, err := c.Do(ctx, frame)
	if err != nil {
		return nil, nil, err
	}
	s, err := protocol.ParseSent(reply)
	if err != nil {
		return nil, nil, fmt.Errorf("expected SENT reply: %w", err)
	}
	sentMu.Lock()
	sent = s
	for _, f := range early {
		if match(s, f) {
			sentMu.Unlock()
			return f, s, nil
		}
	}
	sentMu.Unlock()

	t := time.NewTimer(requestTimeout(s.TimeoutMS, factor))
	defer t.Stop()
	select {
	case f := <-ch:
		return f, s, nil
	case <-t.C:
		return nil, s, ErrNoReply
	case <-ctx.Done():
		return nil, s, ctx.Err()
	case <-c.done:
		return nil, s, ErrClosed
	}
}

// WithRequestLock runs fn while holding the mesh-request lock, for
// multi-step sequences (paged neighbour fetches) that must not interleave.
func (c *Client) WithRequestLock(fn func(req func(ctx context.Context, frame []byte, match func(*protocol.Sent, []byte) bool, factor float64) ([]byte, *protocol.Sent, error)) error) error {
	c.reqMu.Lock()
	defer c.reqMu.Unlock()
	return fn(c.meshRequestLocked)
}

// Trace sends a trace and waits for its TRACE_DATA push. Traces do not use
// the firmware's request matchers, so they do not take the request lock.
func (c *Client) Trace(ctx context.Context, tag, auth uint32, hashSize int, hops []byte) (*protocol.TraceData, *protocol.Sent, error) {
	frame, err := protocol.SendTracePath(tag, auth, hashSize, hops)
	if err != nil {
		return nil, nil, err
	}
	id, ch := c.addWaiter(func(f []byte) bool {
		if f[0] != protocol.PushTraceData {
			return false
		}
		td, err := protocol.ParseTraceData(f)
		return err == nil && td.Tag == tag
	})
	defer c.removeWaiter(id)
	reply, err := c.Do(ctx, frame)
	if err != nil {
		return nil, nil, err
	}
	s, err := protocol.ParseSent(reply)
	if err != nil {
		return nil, nil, err
	}
	// A trace goes out and comes back: double the one-way estimate.
	t := time.NewTimer(requestTimeout(s.TimeoutMS, 2))
	defer t.Stop()
	select {
	case f := <-ch:
		td, err := protocol.ParseTraceData(f)
		return td, s, err
	case <-t.C:
		return nil, s, ErrNoReply
	case <-ctx.Done():
		return nil, s, ctx.Err()
	case <-c.done:
		return nil, s, ErrClosed
	}
}

// WaitPush waits for a push accepted by match (registered now).
func (c *Client) WaitPush(ctx context.Context, match func([]byte) bool, timeout time.Duration) ([]byte, error) {
	id, ch := c.addWaiter(match)
	defer c.removeWaiter(id)
	t := time.NewTimer(timeout)
	defer t.Stop()
	select {
	case f := <-ch:
		return f, nil
	case <-t.C:
		return nil, ErrTimeout
	case <-ctx.Done():
		return nil, ctx.Err()
	case <-c.done:
		return nil, ErrClosed
	}
}

// Waiter registers a push waiter now and returns a function to await it.
// Used when the triggering action is sent separately (DM ACKs).
func (c *Client) Waiter(match func([]byte) bool) (wait func(ctx context.Context, timeout time.Duration) ([]byte, error), cancel func()) {
	id, ch := c.addWaiter(match)
	cancel = func() { c.removeWaiter(id) }
	wait = func(ctx context.Context, timeout time.Duration) ([]byte, error) {
		t := time.NewTimer(timeout)
		defer t.Stop()
		select {
		case f := <-ch:
			return f, nil
		case <-t.C:
			return nil, ErrTimeout
		case <-ctx.Done():
			return nil, ctx.Err()
		case <-c.done:
			return nil, ErrClosed
		}
	}
	return wait, cancel
}

// WaitPushAfter registers a push waiter, writes a command that has no
// direct reply (self telemetry), and waits for the matching push.
func (c *Client) WaitPushAfter(ctx context.Context, frame []byte, match func([]byte) bool, timeout time.Duration) ([]byte, error) {
	id, ch := c.addWaiter(match)
	defer c.removeWaiter(id)
	if err := c.Send(frame); err != nil {
		return nil, err
	}
	t := time.NewTimer(timeout)
	defer t.Stop()
	select {
	case f := <-ch:
		return f, nil
	case <-t.C:
		return nil, ErrTimeout
	case <-ctx.Done():
		return nil, ctx.Err()
	case <-c.done:
		return nil, ErrClosed
	}
}
