// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

// Package packet decodes raw MeshCore over-the-air packets as delivered by
// the companion's RX-log push, and implements the mesh cryptography needed to
// decrypt them (ECDH peer datagrams, channel PSKs, advert signatures, ACK
// CRCs, region transport codes).
package packet

import (
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"strings"
)

// Route types (header bits 0-1).
const (
	RouteTransportFlood  = 0
	RouteFlood           = 1
	RouteDirect          = 2
	RouteTransportDirect = 3
)

// Payload types (header bits 2-5).
const (
	TypeReq       = 0x00
	TypeResponse  = 0x01
	TypeTxtMsg    = 0x02
	TypeAck       = 0x03
	TypeAdvert    = 0x04
	TypeGrpTxt    = 0x05
	TypeGrpData   = 0x06
	TypeAnonReq   = 0x07
	TypePath      = 0x08
	TypeTrace     = 0x09
	TypeMultipart = 0x0A
	TypeControl   = 0x0B
	TypeRawCustom = 0x0F
)

// TypeName returns the payload type mnemonic.
func TypeName(t int) string {
	switch t {
	case TypeReq:
		return "REQ"
	case TypeResponse:
		return "RESPONSE"
	case TypeTxtMsg:
		return "TXT_MSG"
	case TypeAck:
		return "ACK"
	case TypeAdvert:
		return "ADVERT"
	case TypeGrpTxt:
		return "GRP_TXT"
	case TypeGrpData:
		return "GRP_DATA"
	case TypeAnonReq:
		return "ANON_REQ"
	case TypePath:
		return "PATH"
	case TypeTrace:
		return "TRACE"
	case TypeMultipart:
		return "MULTIPART"
	case TypeControl:
		return "CONTROL"
	case TypeRawCustom:
		return "RAW_CUSTOM"
	}
	return "UNKNOWN"
}

// RouteName returns the route type mnemonic.
func RouteName(r int) string {
	switch r {
	case RouteTransportFlood:
		return "TRANSPORT_FLOOD"
	case RouteFlood:
		return "FLOOD"
	case RouteDirect:
		return "DIRECT"
	case RouteTransportDirect:
		return "TRANSPORT_DIRECT"
	}
	return "?"
}

// Packet is a parsed over-the-air packet.
type Packet struct {
	Raw          []byte    `json:"-"`
	Route        int       `json:"route"`
	Type         int       `json:"type"`
	Version      int       `json:"version"`
	HasTransport bool      `json:"has_transport"`
	Transport    [2]uint16 `json:"transport"`
	PathLenByte  byte      `json:"path_len_byte"`
	// For non-TRACE packets: hop hashes. For TRACE: SNR bytes (see Trace).
	PathHashSize int    `json:"path_hash_size"`
	PathHops     int    `json:"path_hops"`
	Path         []byte `json:"-"`
	Payload      []byte `json:"-"`
	Hash         string `json:"hash"` // 16 uppercase hex chars
}

// Flood reports whether the packet is flood-routed.
func (p *Packet) Flood() bool { return p.Route == RouteFlood || p.Route == RouteTransportFlood }

// PathHex returns the path as per-hop hex hashes.
func (p *Packet) PathHex() []string {
	if p.Type == TypeTrace {
		return nil
	}
	out := make([]string, 0, p.PathHops)
	for i := 0; i+p.PathHashSize <= len(p.Path); i += p.PathHashSize {
		out = append(out, hex.EncodeToString(p.Path[i:i+p.PathHashSize]))
	}
	return out
}

// Errors returned by Parse.
var (
	ErrTooShort       = errors.New("packet too short")
	ErrBadVersion     = errors.New("unsupported payload version")
	ErrBadPath        = errors.New("invalid path length")
	ErrPayloadTooLong = errors.New("payload exceeds 184 bytes")
)

// Parse decodes the packet framing (not the payload).
func Parse(raw []byte) (*Packet, error) {
	if len(raw) < 2 {
		return nil, ErrTooShort
	}
	h := raw[0]
	p := &Packet{Raw: raw, Route: int(h & 3), Type: int(h>>2) & 0x0F, Version: int(h >> 6)}
	if p.Version != 0 {
		return nil, ErrBadVersion
	}
	i := 1
	if p.Route == RouteTransportFlood || p.Route == RouteTransportDirect {
		if len(raw) < 6 {
			return nil, ErrTooShort
		}
		p.HasTransport = true
		p.Transport[0] = binary.LittleEndian.Uint16(raw[1:3])
		p.Transport[1] = binary.LittleEndian.Uint16(raw[3:5])
		i = 5
	}
	p.PathLenByte = raw[i]
	i++
	if p.Type == TypeTrace {
		p.PathHashSize = 1
		p.PathHops = int(p.PathLenByte)
		if p.PathHops > 64 || i+p.PathHops > len(raw) {
			return nil, ErrBadPath
		}
		p.Path = raw[i : i+p.PathHops]
		i += p.PathHops
	} else {
		sz := int(p.PathLenByte>>6) + 1
		n := int(p.PathLenByte & 63)
		if sz == 4 || n*sz > 64 || i+n*sz > len(raw) {
			return nil, ErrBadPath
		}
		p.PathHashSize, p.PathHops = sz, n
		p.Path = raw[i : i+n*sz]
		i += n * sz
	}
	p.Payload = raw[i:]
	if len(p.Payload) > 184 {
		return nil, ErrPayloadTooLong
	}
	if len(p.Payload) == 0 {
		return nil, ErrTooShort
	}
	p.Hash = Hash(p)
	return p, nil
}

// Hash computes the firmware de-duplication hash: SHA256(type ‖ [TRACE:
// path_len u16 LE] ‖ payload)[0:8].
func Hash(p *Packet) string {
	s := sha256.New()
	s.Write([]byte{byte(p.Type)}) //nolint:gosec
	if p.Type == TypeTrace {
		s.Write([]byte{p.PathLenByte, 0})
	}
	s.Write(p.Payload)
	return strings.ToUpper(hex.EncodeToString(s.Sum(nil)[:8]))
}
