// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package transport

import (
	"bytes"
	"context"
	"errors"
	"io"
	"net"
	"strings"
	"testing"
)

type duplex struct {
	io.Reader
	bytes.Buffer
}

func (*duplex) Close() error { return nil }

func (d *duplex) Read(p []byte) (int, error) { return d.Reader.Read(p) }

func conn(in []byte) (Conn, *duplex) {
	d := &duplex{Reader: bytes.NewReader(in)}
	return NewFramed(d, "test"), d
}

func fromRadio(payload []byte) []byte {
	return append([]byte{'>', byte(len(payload)), byte(len(payload) >> 8)}, payload...)
}

func TestReadFrame(t *testing.T) {
	c, _ := conn(append(fromRadio([]byte{1, 2, 3}), fromRadio([]byte{9})...))
	for _, want := range [][]byte{{1, 2, 3}, {9}} {
		got, err := c.ReadFrame()
		if err != nil || !bytes.Equal(got, want) {
			t.Fatalf("got %v, %v; want %v", got, err, want)
		}
	}
	if _, err := c.ReadFrame(); !errors.Is(err, io.EOF) {
		t.Fatalf("at end of stream: %v", err)
	}
}

func TestReadFrameSkipsJunkBetweenFrames(t *testing.T) {
	in := append([]byte("boot: debug text\r\n"), fromRadio([]byte{7, 7})...)
	c, _ := conn(in)
	got, err := c.ReadFrame()
	if err != nil || !bytes.Equal(got, []byte{7, 7}) {
		t.Fatalf("got %v, %v", got, err)
	}
	if c.(*framed).junk == 0 {
		t.Error("skipped bytes were not counted")
	}
}

func TestReadFrameResynchronisesAfterABogusHeader(t *testing.T) {
	zeroLen := []byte{'>', 0, 0}
	tooBig := []byte{'>', byte(MaxFrame + 1), 0}
	in := append(append(zeroLen, tooBig...), fromRadio([]byte{4, 5})...)
	c, _ := conn(in)
	got, err := c.ReadFrame()
	if err != nil || !bytes.Equal(got, []byte{4, 5}) {
		t.Fatalf("got %v, %v", got, err)
	}
}

func TestReadFrameAcceptsTheLargestFrame(t *testing.T) {
	payload := bytes.Repeat([]byte{0xAB}, MaxFrame)
	c, _ := conn(fromRadio(payload))
	got, err := c.ReadFrame()
	if err != nil || !bytes.Equal(got, payload) {
		t.Fatalf("len %d, %v", len(got), err)
	}
}

func TestReadFrameTruncatedStreamIsAnError(t *testing.T) {
	whole := fromRadio([]byte{1, 2, 3, 4})
	for _, cut := range []int{2, 4, len(whole) - 1} {
		c, _ := conn(whole[:cut])
		if _, err := c.ReadFrame(); err == nil {
			t.Errorf("cut at %d: %v", cut, err)
		}
	}
}

func TestWriteFrame(t *testing.T) {
	c, d := conn(nil)
	if err := c.WriteFrame([]byte{0x16, 0x03}); err != nil {
		t.Fatal(err)
	}
	if want := []byte{'<', 2, 0, 0x16, 0x03}; !bytes.Equal(d.Bytes(), want) {
		t.Fatalf("wrote %v, want %v", d.Bytes(), want)
	}
}

func TestWriteFrameRejectsEmptyAndOversizeFrames(t *testing.T) {
	c, d := conn(nil)
	if err := c.WriteFrame(nil); err == nil {
		t.Error("empty frame accepted")
	}
	if err := c.WriteFrame(make([]byte, MaxFrame+1)); !errors.Is(err, ErrFrameTooLarge) {
		t.Errorf("oversize frame: %v", err)
	}
	if d.Len() != 0 {
		t.Error("a rejected frame was partly written")
	}
	if err := c.WriteFrame(make([]byte, MaxFrame)); err != nil {
		t.Errorf("largest frame refused: %v", err)
	}
}

func TestDescribe(t *testing.T) {
	c, _ := conn(nil)
	if c.Describe() != "test" {
		t.Fatal(c.Describe())
	}
}

func TestDialTCPExchangesFrames(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	got := make(chan []byte, 1)
	go func() {
		s, err := ln.Accept()
		if err != nil {
			return
		}
		defer s.Close()
		buf := make([]byte, 5)
		_, _ = io.ReadFull(s, buf)
		got <- buf
		_, _ = s.Write(fromRadio([]byte{0xEE}))
	}()
	c, err := DialTCP(context.Background(), ln.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	if !strings.HasPrefix(c.Describe(), "tcp://127.0.0.1:") {
		t.Errorf("describe: %s", c.Describe())
	}
	if err := c.WriteFrame([]byte{1, 2}); err != nil {
		t.Fatal(err)
	}
	if b := <-got; !bytes.Equal(b, []byte{'<', 2, 0, 1, 2}) {
		t.Errorf("server saw %v", b)
	}
	if f, err := c.ReadFrame(); err != nil || !bytes.Equal(f, []byte{0xEE}) {
		t.Errorf("client read %v, %v", f, err)
	}
}

func TestDialTCPFailsWhenNothingListens(t *testing.T) {
	ln, _ := net.Listen("tcp", "127.0.0.1:0")
	addr := ln.Addr().String()
	_ = ln.Close()
	if _, err := DialTCP(context.Background(), addr); err == nil {
		t.Fatal("dial to a closed port succeeded")
	}
}

func TestDialTCPHonoursCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := DialTCP(ctx, "192.0.2.1:5000"); err == nil {
		t.Fatal("dial with a cancelled context succeeded")
	}
}

func TestOpenSerialReportsMissingPort(t *testing.T) {
	_, err := OpenSerial("/dev/hoplight-no-such-port", 115200)
	if err == nil || !strings.Contains(err.Error(), "/dev/hoplight-no-such-port") {
		t.Fatalf("error should name the port: %v", err)
	}
}
