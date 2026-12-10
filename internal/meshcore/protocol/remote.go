// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package protocol

import (
	"bytes"
	"encoding/binary"
	"encoding/hex"
	"strings"
)

// RepeaterStatus is the RepeaterStats / ServerStats struct returned by
// REQ_TYPE_GET_STATUS. Room servers share offsets 0..47 and then carry post
// counters instead of rx airtime / receive errors.
type RepeaterStatus struct {
	BatteryMV   int     `json:"battery_mv"`
	TxQueueLen  int     `json:"tx_queue_len"`
	NoiseFloor  int     `json:"noise_floor"`
	LastRSSI    int     `json:"last_rssi"`
	PacketsRecv uint32  `json:"packets_recv"`
	PacketsSent uint32  `json:"packets_sent"`
	TxAirSecs   uint32  `json:"tx_air_secs"`
	UptimeSecs  uint32  `json:"uptime_secs"`
	SentFlood   uint32  `json:"sent_flood"`
	SentDirect  uint32  `json:"sent_direct"`
	RecvFlood   uint32  `json:"recv_flood"`
	RecvDirect  uint32  `json:"recv_direct"`
	ErrEvents   uint16  `json:"err_events"`
	LastSNR     float64 `json:"last_snr"`
	DirectDups  uint16  `json:"direct_dups"`
	FloodDups   uint16  `json:"flood_dups"`
	RxAirSecs   *uint32 `json:"rx_air_secs,omitempty"`
	RecvErrors  *uint32 `json:"recv_errors,omitempty"`
	Posted      *uint16 `json:"posted,omitempty"`
	PostPush    *uint16 `json:"post_push,omitempty"`
}

// ParseRepeaterStatus decodes the status struct; room selects the
// ServerStats tail. Trailing AES padding is ignored.
func ParseRepeaterStatus(b []byte, room bool) (*RepeaterStatus, error) {
	if len(b) < 48 {
		return nil, ErrShort
	}
	s := &RepeaterStatus{
		BatteryMV:   int(le.Uint16(b[0:])),
		TxQueueLen:  int(le.Uint16(b[2:])),
		NoiseFloor:  int(int16(le.Uint16(b[4:]))), //nolint:gosec
		LastRSSI:    int(int16(le.Uint16(b[6:]))), //nolint:gosec
		PacketsRecv: le.Uint32(b[8:]),
		PacketsSent: le.Uint32(b[12:]),
		TxAirSecs:   le.Uint32(b[16:]),
		UptimeSecs:  le.Uint32(b[20:]),
		SentFlood:   le.Uint32(b[24:]),
		SentDirect:  le.Uint32(b[28:]),
		RecvFlood:   le.Uint32(b[32:]),
		RecvDirect:  le.Uint32(b[36:]),
		ErrEvents:   le.Uint16(b[40:]),
		LastSNR:     float64(int16(le.Uint16(b[42:]))) / 4, //nolint:gosec
		DirectDups:  le.Uint16(b[44:]),
		FloodDups:   le.Uint16(b[46:]),
	}
	if room {
		if len(b) >= 52 {
			p, pp := le.Uint16(b[48:]), le.Uint16(b[50:])
			s.Posted, s.PostPush = &p, &pp
		}
		return s, nil
	}
	if len(b) >= 52 {
		v := le.Uint32(b[48:])
		s.RxAirSecs = &v
	}
	if len(b) >= 56 {
		v := le.Uint32(b[52:])
		s.RecvErrors = &v
	}
	return s, nil
}

// NeighbourEntry is one row of a repeater's neighbour table.
type NeighbourEntry struct {
	Prefix       string  `json:"prefix"`
	HeardSecsAgo uint32  `json:"heard_secs_ago"`
	SNR          float64 `json:"snr"`
}

// NeighboursPage is one REQ_TYPE_GET_NEIGHBOURS response.
type NeighboursPage struct {
	Total   int              `json:"total"`
	Entries []NeighbourEntry `json:"entries"`
}

// ParseNeighbours decodes a neighbours response body with the requested
// prefix length.
func ParseNeighbours(b []byte, prefixLen int) (*NeighboursPage, error) {
	if len(b) < 4 {
		return nil, ErrShort
	}
	p := &NeighboursPage{Total: int(int16(le.Uint16(b[0:])))} //nolint:gosec
	n := int(le.Uint16(b[2:]))
	off := 4
	for i := 0; i < n && off+prefixLen+5 <= len(b); i++ {
		e := NeighbourEntry{
			Prefix:       hex.EncodeToString(b[off : off+prefixLen]),
			HeardSecsAgo: le.Uint32(b[off+prefixLen:]),
			SNR:          float64(int8(b[off+prefixLen+4])) / 4, //nolint:gosec
		}
		p.Entries = append(p.Entries, e)
		off += prefixLen + 5
	}
	return p, nil
}

// ACLEntry is one access-list row.
type ACLEntry struct {
	Prefix      string `json:"prefix"`
	Permissions int    `json:"permissions"`
	Role        string `json:"role"`
}

// RoleName names the low two permission bits.
func RoleName(perm int) string {
	switch perm & 3 {
	case 0:
		return "guest"
	case 1:
		return "read-only"
	case 2:
		return "read-write"
	}
	return "admin"
}

// ParseACL decodes an access-list response body.
func ParseACL(b []byte) []ACLEntry {
	out := []ACLEntry{}
	for off := 0; off+7 <= len(b); off += 7 {
		key := b[off : off+6]
		if bytes.Equal(key, make([]byte, 6)) {
			break
		}
		out = append(out, ACLEntry{Prefix: hex.EncodeToString(key), Permissions: int(b[off+6]), Role: RoleName(int(b[off+6]))})
	}
	return out
}

// OwnerInfo is the REQ_TYPE_GET_OWNER_INFO response.
type OwnerInfo struct {
	FirmwareVersion string `json:"firmware_version"`
	Name            string `json:"name"`
	Owner           string `json:"owner"`
}

// ParseOwnerInfo decodes "<fw>\n<name>\n<owner>" (owner may contain \n).
func ParseOwnerInfo(b []byte) *OwnerInfo {
	s := strings.TrimRight(toValidUTF8(b), "\x00")
	parts := strings.SplitN(s, "\n", 3)
	o := &OwnerInfo{}
	if len(parts) > 0 {
		o.FirmwareVersion = parts[0]
	}
	if len(parts) > 1 {
		o.Name = parts[1]
	}
	if len(parts) > 2 {
		o.Owner = parts[2]
	}
	return o
}

// LPPValue is one decoded Cayenne LPP record.
type LPPValue struct {
	Channel int    `json:"channel"`
	Type    int    `json:"type"`
	Name    string `json:"name"`
	Value   any    `json:"value"`
	Unit    string `json:"unit,omitempty"`
}

type lppType struct {
	name   string
	size   int
	div    float64
	signed bool
	unit   string
}

var lppTypes = map[byte]lppType{
	0:   {"digital_input", 1, 1, false, ""},
	1:   {"digital_output", 1, 1, false, ""},
	2:   {"analog_input", 2, 100, true, ""},
	3:   {"analog_output", 2, 100, true, ""},
	100: {"generic", 4, 1, false, ""},
	101: {"illuminance", 2, 1, false, "lx"},
	102: {"presence", 1, 1, false, ""},
	103: {"temperature", 2, 10, true, "°C"},
	104: {"humidity", 1, 2, false, "%"},
	115: {"pressure", 2, 10, false, "hPa"},
	116: {"voltage", 2, 100, true, "V"}, // read signed, as reference clients do
	117: {"current", 2, 1000, true, "A"},
	118: {"frequency", 4, 1, false, "Hz"},
	120: {"percentage", 1, 1, false, "%"},
	121: {"altitude", 2, 1, true, "m"},
	125: {"concentration", 2, 1, false, "ppm"},
	128: {"power", 2, 1, false, "W"},
	130: {"distance", 4, 1000, false, "m"},
	131: {"energy", 4, 1000, false, "kWh"},
	132: {"direction", 2, 1, false, "°"},
	133: {"unixtime", 4, 1, false, "s"},
	142: {"switch", 1, 1, false, ""},
}

func beInt(b []byte, signed bool) int64 {
	var v uint64
	for _, x := range b {
		v = v<<8 | uint64(x)
	}
	if signed {
		bits := uint(len(b) * 8)
		if v&(1<<(bits-1)) != 0 {
			return int64(v) - int64(1)<<bits //nolint:gosec
		}
	}
	return int64(v) //nolint:gosec
}

// ParseLPP decodes Cayenne LPP records, stopping at channel 0 (AES padding)
// or the first unknown type.
func ParseLPP(b []byte) []LPPValue {
	out := []LPPValue{}
	for i := 0; i+2 <= len(b); {
		ch, typ := b[i], b[i+1]
		if ch == 0 {
			break
		}
		i += 2
		switch typ {
		case 113, 134: // accelerometer / gyrometer: 3 x i16
			if i+6 > len(b) {
				return out
			}
			div := 1000.0
			name, unit := "accelerometer", "G"
			if typ == 134 {
				div, name, unit = 100, "gyrometer", "°/s"
			}
			out = append(out, LPPValue{Channel: int(ch), Type: int(typ), Name: name, Unit: unit, Value: map[string]float64{
				"x": float64(beInt(b[i:i+2], true)) / div, "y": float64(beInt(b[i+2:i+4], true)) / div, "z": float64(beInt(b[i+4:i+6], true)) / div}})
			i += 6
		case 135: // colour
			if i+3 > len(b) {
				return out
			}
			out = append(out, LPPValue{Channel: int(ch), Type: int(typ), Name: "colour", Value: map[string]int{"r": int(b[i]), "g": int(b[i+1]), "b": int(b[i+2])}})
			i += 3
		case 136: // GPS
			if i+9 > len(b) {
				return out
			}
			out = append(out, LPPValue{Channel: int(ch), Type: int(typ), Name: "gps", Value: map[string]float64{
				"lat": float64(beInt(b[i:i+3], true)) / 10000, "lon": float64(beInt(b[i+3:i+6], true)) / 10000, "alt": float64(beInt(b[i+6:i+9], true)) / 100}})
			i += 9
		default:
			t, ok := lppTypes[typ]
			if !ok || i+t.size > len(b) {
				return out
			}
			raw := beInt(b[i:i+t.size], t.signed)
			var v any = raw
			if t.div != 1 {
				v = float64(raw) / t.div
			}
			out = append(out, LPPValue{Channel: int(ch), Type: int(typ), Name: t.name, Value: v, Unit: t.unit})
			i += t.size
		}
	}
	return out
}

// PutU32 is a small helper for callers building request bodies.
func PutU32(v uint32) []byte {
	b := make([]byte, 4)
	binary.LittleEndian.PutUint32(b, v)
	return b
}
