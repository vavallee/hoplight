// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package radio

import (
	"context"
	"encoding/binary"
	"errors"
	"fmt"

	"github.com/vavallee/hoplight/internal/meshcore/client"
	"github.com/vavallee/hoplight/internal/meshcore/protocol"
)

// signChunk is the data carried per CMD_SIGN_DATA frame; the firmware's
// frames are at most 176 bytes.
const signChunk = 128

// Sign has the radio sign data with its own identity key and returns the
// 64-byte Ed25519 signature. The private key does not leave the radio.
func (s *Service) Sign(ctx context.Context, data []byte) ([]byte, error) {
	cli, err := s.client()
	if err != nil {
		return nil, err
	}
	// The radio holds one signing buffer, so signatures are made one at a time.
	s.signMu.Lock()
	defer s.signMu.Unlock()

	f, err := cli.Do(ctx, protocol.Simple(protocol.CmdSignStart))
	if err != nil {
		return nil, fmt.Errorf("sign start: %w", err)
	}
	if err := client.Expect(f, protocol.RespSignStart); err != nil {
		return nil, fmt.Errorf("sign start: %w", err)
	}
	if len(f) >= 6 {
		if max := binary.LittleEndian.Uint32(f[2:6]); uint32(len(data)) > max { //nolint:gosec
			return nil, fmt.Errorf("%d bytes is more than the radio can sign (%d)", len(data), max)
		}
	}
	for len(data) > 0 {
		n := min(len(data), signChunk)
		f, err := cli.Do(ctx, append([]byte{protocol.CmdSignData}, data[:n]...))
		if err != nil {
			return nil, fmt.Errorf("sign data: %w", err)
		}
		if err := client.Expect(f, protocol.RespOK); err != nil {
			return nil, fmt.Errorf("sign data: %w", err)
		}
		data = data[n:]
	}
	f, err = cli.Do(ctx, protocol.Simple(protocol.CmdSignFinish))
	if err != nil {
		return nil, fmt.Errorf("sign finish: %w", err)
	}
	if err := client.Expect(f, protocol.RespSignature); err != nil {
		return nil, fmt.Errorf("sign finish: %w", err)
	}
	if len(f) < 65 {
		return nil, errors.New("sign finish: short signature")
	}
	return append([]byte(nil), f[1:65]...), nil
}
