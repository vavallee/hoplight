// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package protocol

import (
	"errors"
	"strings"
)

// Anonymous request kinds, the first byte of the data a CMD_SEND_ANON_REQ
// carries. Repeater firmware (examples/simple_repeater/MyMesh.cpp,
// ANON_REQ_TYPE_*) tells them from a login by this byte: a password starts
// with 0 or a printable character (>= 0x20).
const (
	AnonReqRegions byte = 0x01
	AnonReqOwner   byte = 0x02
	AnonReqBasic   byte = 0x03 // the repeater's clock and a few feature flags
)

// AnonReqBody builds the data of an anonymous request: the kind, then the path
// the repeater should send its reply along. The repeater uses that path as
// given, so it is the path to the repeater read backwards, hop by hop: the
// last hop on the way out is the first on the way back. outPathLen and outPath
// are the contact's out path as the radio stores it.
func AnonReqBody(kind, outPathLen byte, outPath []byte) ([]byte, error) {
	if kind != AnonReqRegions && kind != AnonReqOwner && kind != AnonReqBasic {
		return nil, errors.New("unknown anonymous request kind")
	}
	n := PathByteLen(outPathLen)
	if n < 0 || n != len(outPath) {
		return nil, errors.New("no usable out path")
	}
	size := PathHashSize(outPathLen)
	b := make([]byte, 0, 2+n)
	b = append(b, kind, outPathLen)
	for i := n - size; i >= 0; i -= size {
		b = append(b, outPath[i:i+size]...)
	}
	return b, nil
}

// anonBody splits an anonymous response body into the repeater's clock and the
// rest.
func anonBody(b []byte) (uint32, []byte, error) {
	if len(b) < 4 {
		return 0, nil, ErrShort
	}
	return le.Uint32(b[:4]), b[4:], nil
}

// AnonRegions is the answer to an AnonReqRegions request: the regions the
// repeater floods for.
type AnonRegions struct {
	ServerTime uint32   `json:"server_time"`
	Wildcard   bool     `json:"wildcard"` // floods packets with no region too
	Regions    []string `json:"regions"`
}

// ParseAnonRegions decodes the response body to AnonReqRegions: the repeater's
// clock, then comma separated region names, with "*" for the wildcard.
func ParseAnonRegions(b []byte) (*AnonRegions, error) {
	ts, rest, err := anonBody(b)
	if err != nil {
		return nil, err
	}
	out := &AnonRegions{ServerTime: ts, Regions: []string{}}
	for _, name := range strings.Split(strings.TrimRight(toValidUTF8(rest), "\x00"), ",") {
		switch name = strings.TrimSpace(name); name {
		case "":
		case "*":
			out.Wildcard = true
		default:
			out.Regions = append(out.Regions, name)
		}
	}
	return out, nil
}

// AnonOwner is the answer to an AnonReqOwner request.
type AnonOwner struct {
	ServerTime uint32 `json:"server_time"`
	Name       string `json:"name"`
	Owner      string `json:"owner"`
}

// ParseAnonOwner decodes the response body to AnonReqOwner: the repeater's
// clock, then "<name>\n<owner info>" (the owner text may contain newlines).
func ParseAnonOwner(b []byte) (*AnonOwner, error) {
	ts, rest, err := anonBody(b)
	if err != nil {
		return nil, err
	}
	name, owner, _ := strings.Cut(strings.TrimRight(toValidUTF8(rest), "\x00"), "\n")
	return &AnonOwner{ServerTime: ts, Name: name, Owner: owner}, nil
}

// AnonBasic is the answer to an AnonReqBasic request.
type AnonBasic struct {
	ServerTime uint32 `json:"server_time"`
	// Disabled is set when the repeater has forwarding switched off.
	Disabled bool `json:"disabled"`
	// Bridge is "uart" or "espnow" when the repeater is a bridge, else "".
	Bridge string `json:"bridge"`
}

// ParseAnonBasic decodes the response body to AnonReqBasic: the repeater's
// clock and one feature byte (0x80 forwarding disabled; low bits 1 = UART
// bridge, 3 = ESP-NOW bridge).
func ParseAnonBasic(b []byte) (*AnonBasic, error) {
	ts, rest, err := anonBody(b)
	if err != nil {
		return nil, err
	}
	if len(rest) < 1 {
		return nil, ErrShort
	}
	out := &AnonBasic{ServerTime: ts, Disabled: rest[0]&0x80 != 0}
	switch rest[0] & 0x03 {
	case 1:
		out.Bridge = "uart"
	case 3:
		out.Bridge = "espnow"
	}
	return out, nil
}
