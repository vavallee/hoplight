// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package packet

import (
	"bytes"
	"encoding/binary"
	"encoding/hex"
	"fmt"
	"strings"
	"unicode/utf8"
)

// Advert is a decoded ADVERT payload.
type Advert struct {
	PublicKey string   `json:"public_key"`
	Timestamp uint32   `json:"timestamp"`
	SigValid  bool     `json:"signature_valid"`
	NodeType  int      `json:"node_type"`
	Lat       *float64 `json:"lat,omitempty"`
	Lon       *float64 `json:"lon,omitempty"`
	Name      string   `json:"name"`
	Feat1     *uint16  `json:"feat1,omitempty"`
	Feat2     *uint16  `json:"feat2,omitempty"`
}

// DecodeAdvert parses an ADVERT payload and verifies its signature.
func DecodeAdvert(p []byte) (*Advert, error) {
	if len(p) < 100 {
		return nil, ErrTooShort
	}
	a := &Advert{PublicKey: hex.EncodeToString(p[:32]), Timestamp: binary.LittleEndian.Uint32(p[32:36]), SigValid: VerifyAdvert(p)}
	app := p[100:]
	if len(app) == 0 {
		return a, nil
	}
	flags := app[0]
	a.NodeType = int(flags & 0x0F)
	i := 1
	if flags&0x10 != 0 {
		if len(app) < i+8 {
			return a, fmt.Errorf("advert location truncated")
		}
		lat := float64(int32(binary.LittleEndian.Uint32(app[i:]))) / 1e6   //nolint:gosec
		lon := float64(int32(binary.LittleEndian.Uint32(app[i+4:]))) / 1e6 //nolint:gosec
		a.Lat, a.Lon = &lat, &lon
		i += 8
	}
	if flags&0x20 != 0 {
		if len(app) < i+2 {
			return a, fmt.Errorf("advert feat1 truncated")
		}
		v := binary.LittleEndian.Uint16(app[i:])
		a.Feat1 = &v
		i += 2
	}
	if flags&0x40 != 0 {
		if len(app) < i+2 {
			return a, fmt.Errorf("advert feat2 truncated")
		}
		v := binary.LittleEndian.Uint16(app[i:])
		a.Feat2 = &v
		i += 2
	}
	if flags&0x80 != 0 && i <= len(app) {
		a.Name = validUTF8(bytes.TrimRight(app[i:], "\x00"))
	}
	return a, nil
}

func validUTF8(b []byte) string {
	if utf8.Valid(b) {
		return string(b)
	}
	return strings.ToValidUTF8(string(b), "�")
}

// Datagram is the envelope of REQ/RESPONSE/TXT_MSG/PATH payloads.
type Datagram struct {
	Dest byte
	Src  byte
	MAC  []byte
	CT   []byte
}

// SplitDatagram splits a peer datagram payload.
func SplitDatagram(p []byte) (*Datagram, error) {
	if len(p) <= 4 || (len(p)-4)%16 != 0 {
		return nil, ErrTooShort
	}
	return &Datagram{Dest: p[0], Src: p[1], MAC: p[2:4], CT: p[4:]}, nil
}

// AnonReq is the envelope of an ANON_REQ payload.
type AnonReq struct {
	Dest      byte
	SenderPub [32]byte
	MAC       []byte
	CT        []byte
}

// SplitAnonReq splits an ANON_REQ payload.
func SplitAnonReq(p []byte) (*AnonReq, error) {
	if len(p) <= 35 || (len(p)-35)%16 != 0 {
		return nil, ErrTooShort
	}
	a := &AnonReq{Dest: p[0], MAC: p[33:35], CT: p[35:]}
	copy(a.SenderPub[:], p[1:33])
	return a, nil
}

// Group is the envelope of GRP_TXT / GRP_DATA payloads.
type Group struct {
	ChannelHash byte
	MAC         []byte
	CT          []byte
}

// SplitGroup splits a group payload.
func SplitGroup(p []byte) (*Group, error) {
	if len(p) <= 3 || (len(p)-3)%16 != 0 {
		return nil, ErrTooShort
	}
	return &Group{ChannelHash: p[0], MAC: p[1:3], CT: p[3:]}, nil
}

// GroupText is decrypted GRP_TXT plaintext.
type GroupText struct {
	Timestamp uint32 `json:"timestamp"`
	TxtType   int    `json:"txt_type"`
	Sender    string `json:"sender"`
	Text      string `json:"text"`
}

// ParseGroupText parses decrypted GRP_TXT plaintext.
func ParseGroupText(pt []byte) (*GroupText, error) {
	if len(pt) < 5 {
		return nil, ErrTooShort
	}
	g := &GroupText{Timestamp: binary.LittleEndian.Uint32(pt[:4]), TxtType: int(pt[4] >> 2)}
	body := pt[5:]
	if i := bytes.IndexByte(body, 0); i >= 0 {
		body = body[:i]
	}
	s := validUTF8(body)
	if i := strings.Index(s, ": "); i >= 0 {
		g.Sender, g.Text = s[:i], s[i+2:]
	} else {
		g.Text = s
	}
	return g, nil
}

// TxtMsg is decrypted TXT_MSG plaintext.
type TxtMsg struct {
	Timestamp    uint32 `json:"timestamp"`
	TxtType      int    `json:"txt_type"`
	Attempt      int    `json:"attempt"`
	AuthorPrefix string `json:"author_prefix,omitempty"`
	Text         string `json:"text"`
	// TextBytes are the exact text bytes, for ACK computation.
	TextBytes []byte `json:"-"`
	Flags     byte   `json:"-"`
}

// ParseTxtMsg parses decrypted TXT_MSG plaintext.
func ParseTxtMsg(pt []byte) (*TxtMsg, error) {
	if len(pt) < 5 {
		return nil, ErrTooShort
	}
	m := &TxtMsg{Timestamp: binary.LittleEndian.Uint32(pt[:4]), TxtType: int(pt[4] >> 2), Attempt: int(pt[4] & 3), Flags: pt[4]}
	body := pt[5:]
	if m.TxtType == 2 {
		if len(body) < 4 {
			return nil, ErrTooShort
		}
		m.AuthorPrefix = hex.EncodeToString(body[:4])
		body = body[4:]
	}
	if i := bytes.IndexByte(body, 0); i >= 0 {
		body = body[:i]
	}
	m.TextBytes = append([]byte(nil), body...)
	m.Text = validUTF8(body)
	return m, nil
}

// PathReturn is decrypted PATH plaintext.
type PathReturn struct {
	PathLenByte byte     `json:"path_len_byte"`
	Hops        []string `json:"hops"`
	ExtraType   int      `json:"extra_type"` // 0x0F with 4 bytes means "none"
	Extra       []byte   `json:"-"`
	AckCRC      *uint32  `json:"ack_crc,omitempty"`
}

// ParsePathReturn parses decrypted PATH plaintext.
func ParsePathReturn(pt []byte) (*PathReturn, error) {
	if len(pt) < 2 {
		return nil, ErrTooShort
	}
	pl := pt[0]
	sz := int(pl>>6) + 1
	n := int(pl & 63)
	if sz == 4 || 1+n*sz+1 > len(pt) {
		return nil, ErrBadPath
	}
	r := &PathReturn{PathLenByte: pl}
	path := pt[1 : 1+n*sz]
	for i := 0; i+sz <= len(path); i += sz {
		r.Hops = append(r.Hops, hex.EncodeToString(path[i:i+sz]))
	}
	r.ExtraType = int(pt[1+n*sz] & 0x0F)
	r.Extra = pt[2+n*sz:]
	if r.ExtraType == TypeAck && len(r.Extra) >= 4 {
		v := binary.LittleEndian.Uint32(r.Extra[:4])
		r.AckCRC = &v
	}
	return r, nil
}

// Trace is a decoded TRACE packet.
type Trace struct {
	Tag      uint32    `json:"tag"`
	AuthCode uint32    `json:"auth_code"`
	HashSize int       `json:"hash_size"`
	Route    []string  `json:"route"`
	SNRs     []float64 `json:"snrs"`
	Complete bool      `json:"complete"`
}

// DecodeTrace decodes a TRACE packet (route in payload, SNRs in path).
func DecodeTrace(p *Packet) (*Trace, error) {
	if len(p.Payload) < 9 {
		return nil, ErrTooShort
	}
	t := &Trace{Tag: binary.LittleEndian.Uint32(p.Payload[0:4]), AuthCode: binary.LittleEndian.Uint32(p.Payload[4:8])}
	sz := 1 << (p.Payload[8] & 3)
	t.HashSize = sz
	route := p.Payload[9:]
	for i := 0; i+sz <= len(route); i += sz {
		t.Route = append(t.Route, hex.EncodeToString(route[i:i+sz]))
	}
	for _, b := range p.Path {
		t.SNRs = append(t.SNRs, float64(int8(b))/4) //nolint:gosec
	}
	t.Complete = len(p.Path)*sz >= len(route)
	return t, nil
}

// Control is a decoded CONTROL payload.
type Control struct {
	SubType  int     `json:"sub_type"`
	Tag      uint32  `json:"tag,omitempty"`
	TypeMask int     `json:"type_filter,omitempty"`
	NodeType int     `json:"node_type,omitempty"`
	SNR      float64 `json:"snr,omitempty"`
	Key      string  `json:"key,omitempty"`
}

// DecodeControl decodes node-discovery control payloads.
func DecodeControl(p []byte) (*Control, error) {
	if len(p) < 1 {
		return nil, ErrTooShort
	}
	c := &Control{SubType: int(p[0] & 0xF0)}
	switch c.SubType {
	case 0x80:
		if len(p) >= 6 {
			c.TypeMask = int(p[1])
			c.Tag = binary.LittleEndian.Uint32(p[2:6])
		}
	case 0x90:
		if len(p) >= 6 {
			c.NodeType = int(p[0] & 0x0F)
			c.SNR = float64(int8(p[1])) / 4 //nolint:gosec
			c.Tag = binary.LittleEndian.Uint32(p[2:6])
			c.Key = hex.EncodeToString(p[6:])
		}
	}
	return c, nil
}
