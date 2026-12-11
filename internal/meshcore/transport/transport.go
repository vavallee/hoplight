// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

// Package transport moves companion-protocol frames between HopLight and a
// MeshCore companion radio over TCP (WiFi/Ethernet firmware) or a serial port
// (USB CDC / UART). Both use the same framing:
//
//	app → radio: '<' len_lo len_hi payload
//	radio → app: '>' len_lo len_hi payload
//
// with payloads of at most MaxFrame bytes.
package transport

import (
	"bufio"
	"context"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"net"
	"sync"
	"time"

	"go.bug.st/serial"
)

// MaxFrame is the firmware's MAX_FRAME_SIZE.
const MaxFrame = 176

const (
	markerToRadio   = '<'
	markerFromRadio = '>'
)

// Conn is an open link to a radio.
type Conn interface {
	// ReadFrame blocks until a complete frame arrives.
	ReadFrame() ([]byte, error)
	// WriteFrame sends one frame.
	WriteFrame(frame []byte) error
	Close() error
	// Describe returns a human-readable endpoint description.
	Describe() string
}

// ErrFrameTooLarge is returned for frames over MaxFrame.
var ErrFrameTooLarge = errors.New("frame exceeds 176 bytes")

// framed implements Conn over any byte stream.
type framed struct {
	rw   io.ReadWriteCloser
	r    *bufio.Reader
	wmu  sync.Mutex
	desc string
	// junk counts bytes skipped while resynchronising (debug output, CLI
	// rescue text, line noise).
	junk uint64
}

// NewFramed wraps a stream with companion framing. Exposed for tests and
// simulators.
func NewFramed(rw io.ReadWriteCloser, desc string) Conn {
	return &framed{rw: rw, r: bufio.NewReaderSize(rw, 1024), desc: desc}
}

func (f *framed) ReadFrame() ([]byte, error) {
	for {
		b, err := f.r.ReadByte()
		if err != nil {
			return nil, err
		}
		if b != markerFromRadio {
			f.junk++
			continue
		}
		var hdr [2]byte
		if _, err := io.ReadFull(f.r, hdr[:]); err != nil {
			return nil, err
		}
		n := int(binary.LittleEndian.Uint16(hdr[:]))
		if n == 0 || n > MaxFrame {
			// Not a real frame header; resume scanning after the marker.
			f.junk += 3
			continue
		}
		buf := make([]byte, n)
		if _, err := io.ReadFull(f.r, buf); err != nil {
			return nil, err
		}
		return buf, nil
	}
}

func (f *framed) WriteFrame(frame []byte) error {
	if len(frame) == 0 {
		return errors.New("empty frame")
	}
	if len(frame) > MaxFrame {
		return ErrFrameTooLarge
	}
	out := make([]byte, 3+len(frame))
	out[0] = markerToRadio
	binary.LittleEndian.PutUint16(out[1:3], uint16(len(frame))) //nolint:gosec // bounded by MaxFrame
	copy(out[3:], frame)
	f.wmu.Lock()
	defer f.wmu.Unlock()
	_, err := f.rw.Write(out)
	return err
}

func (f *framed) Close() error     { return f.rw.Close() }
func (f *framed) Describe() string { return f.desc }

// DialTCP connects to a WiFi/Ethernet companion. The firmware accepts one
// client at a time and drops the previous one when a new client connects.
func DialTCP(ctx context.Context, addr string) (Conn, error) {
	// Keep-alive finds a peer that vanished without closing, in about 30 s.
	d := net.Dialer{Timeout: 10 * time.Second, KeepAliveConfig: net.KeepAliveConfig{Enable: true, Idle: 15 * time.Second, Interval: 5 * time.Second, Count: 3}}
	c, err := d.DialContext(ctx, "tcp", addr)
	if err != nil {
		return nil, err
	}
	if tc, ok := c.(*net.TCPConn); ok {
		_ = tc.SetNoDelay(true)
	}
	return NewFramed(c, "tcp://"+addr), nil
}

// OpenSerial opens a USB/UART companion at 8N1.
func OpenSerial(port string, baud int) (Conn, error) {
	p, err := serial.Open(port, &serial.Mode{BaudRate: baud, DataBits: 8, Parity: serial.NoParity, StopBits: serial.OneStopBit})
	if err != nil {
		return nil, fmt.Errorf("open %s: %w", port, err)
	}
	// Some boards reset when DTR toggles; keep both lines asserted.
	_ = p.SetDTR(true)
	_ = p.SetRTS(true)
	return NewFramed(p, "serial://"+port), nil
}
