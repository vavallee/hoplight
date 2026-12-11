// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package packet

import "testing"

// FuzzPackets feeds the over-the-air decoders. Run with
// go test -fuzz FuzzPackets ./internal/meshcore/packet
func FuzzPackets(f *testing.F) {
	f.Add([]byte{0x0A, 0x02, 0xAB, 0xCD, 0x11, 0x22, 0x33, 0x44})
	f.Add([]byte{0x11, 0x00, 1, 2, 3, 4, 5, 6, 7, 8, 9})
	f.Add([]byte{0x26, 0x00, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10})
	f.Fuzz(func(t *testing.T, b []byte) {
		if len(b) > 255 {
			return
		}
		if p, err := Parse(b); err == nil {
			_ = p.PathHex()
			_, _ = DecodeTrace(p)
			_, _ = DecodeAdvert(p.Payload)
			_, _ = DecodeControl(p.Payload)
		}
		_, _ = DecodeAdvert(b)
		_, _ = ParseGroupText(b)
		_, _ = ParseTxtMsg(b)
		_, _ = ParsePathReturn(b)
		_, _ = DecodeControl(b)
	})
}
