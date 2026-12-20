// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package protocol

import (
	"bytes"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"math"
	"strings"
	"unicode/utf8"
)

var le = binary.LittleEndian

// ErrShort is returned when a frame is shorter than its fixed layout.
var ErrShort = errors.New("frame too short")

// DeviceError is a RespErr reply.
type DeviceError struct{ Code byte }

func (e *DeviceError) Error() string {
	switch e.Code {
	case ErrUnsupportedCmd:
		return "radio: unsupported command or malformed request"
	case ErrNotFound:
		return "radio: not found"
	case ErrTableFull:
		return "radio: table full or send failed"
	case ErrBadState:
		return "radio: bad state"
	case ErrFileIO:
		return "radio: storage error"
	case ErrIllegalArg:
		return "radio: illegal argument"
	}
	return fmt.Sprintf("radio: error code %d", e.Code)
}

// cstr decodes a NUL-padded fixed string, stopping at the first NUL.
func cstr(b []byte) string {
	if i := bytes.IndexByte(b, 0); i >= 0 {
		b = b[:i]
	}
	return toValidUTF8(b)
}

// toValidUTF8 replaces invalid sequences; the firmware may truncate text
// mid-rune.
func toValidUTF8(b []byte) string {
	if utf8.Valid(b) {
		return string(b)
	}
	return strings.ToValidUTF8(string(b), "�")
}

// PathByteLen returns the byte length of a path given its encoded length
// byte, or -1 for OutPathUnknown / invalid encodings.
func PathByteLen(enc byte) int {
	if enc == OutPathUnknown {
		return -1
	}
	size := int(enc>>6) + 1
	if size == 4 {
		return -1
	}
	n := int(enc&0x3F) * size
	if n > 64 {
		return -1
	}
	return n
}

// PathHops returns the hop count of an encoded path length (or -1).
func PathHops(enc byte) int {
	if PathByteLen(enc) < 0 {
		return -1
	}
	return int(enc & 0x3F)
}

// PathHashSize returns the per-hop hash size of an encoded path length.
func PathHashSize(enc byte) int { return int(enc>>6) + 1 }

// EncodePathLen encodes a hop count and hash size (1..3).
func EncodePathLen(hops, hashSize int) (byte, error) {
	if hashSize < 1 || hashSize > 3 || hops < 0 || hops > 63 || hops*hashSize > 64 {
		return 0, fmt.Errorf("invalid path: %d hops of %d bytes", hops, hashSize)
	}
	return byte((hashSize-1)<<6 | hops), nil //nolint:gosec // bounded above
}

// SplitPath splits raw path bytes into per-hop hex hashes.
func SplitPath(path []byte, hashSize int) []string {
	if hashSize <= 0 {
		return nil
	}
	out := make([]string, 0, len(path)/hashSize)
	for i := 0; i+hashSize <= len(path); i += hashSize {
		out = append(out, hex.EncodeToString(path[i:i+hashSize]))
	}
	return out
}

// ---------------------------------------------------------------------------
// Command encoders

// AppStart builds CMD_APP_START.
func AppStart(appName string) []byte {
	b := make([]byte, 8, 8+len(appName))
	b[0] = CmdAppStart
	b[1] = 3 // app version byte; ignored by firmware
	return append(b, appName...)
}

// DeviceQuery builds CMD_DEVICE_QUERY declaring protocol version ver.
func DeviceQuery(ver byte) []byte { return []byte{CmdDeviceQuery, ver} }

// Simple builds a one-byte command.
func Simple(code byte) []byte { return []byte{code} }

// WithKey builds [code][pubkey 32].
func WithKey(code byte, pub [32]byte) []byte {
	b := make([]byte, 33)
	b[0] = code
	copy(b[1:], pub[:])
	return b
}

// GetContacts builds CMD_GET_CONTACTS; since=0 lists all.
func GetContacts(since uint32) []byte {
	if since == 0 {
		return []byte{CmdGetContacts}
	}
	b := make([]byte, 5)
	b[0] = CmdGetContacts
	le.PutUint32(b[1:], since)
	return b
}

// SetDeviceTime builds CMD_SET_DEVICE_TIME.
func SetDeviceTime(epoch uint32) []byte {
	b := make([]byte, 5)
	b[0] = CmdSetDeviceTime
	le.PutUint32(b[1:], epoch)
	return b
}

// SendSelfAdvert builds CMD_SEND_SELF_ADVERT (flood or zero-hop).
func SendSelfAdvert(flood bool) []byte {
	if flood {
		return []byte{CmdSendSelfAdvert, 1}
	}
	return []byte{CmdSendSelfAdvert}
}

// SetAdvertName builds CMD_SET_ADVERT_NAME (truncated to 31 bytes on a rune
// boundary).
func SetAdvertName(name string) []byte {
	name = truncateUTF8(name, 31)
	return append([]byte{CmdSetAdvertName}, name...)
}

func truncateUTF8(s string, n int) string {
	if len(s) <= n {
		return s
	}
	for n > 0 && !utf8.RuneStart(s[n]) {
		n--
	}
	return s[:n]
}

// SetAdvertLatLon builds CMD_SET_ADVERT_LATLON.
func SetAdvertLatLon(lat, lon float64) []byte {
	b := make([]byte, 9)
	b[0] = CmdSetAdvertLatLon
	le.PutUint32(b[1:], uint32(int32(lat*1e6))) //nolint:gosec // two's complement intended
	le.PutUint32(b[5:], uint32(int32(lon*1e6))) //nolint:gosec
	return b
}

// SendTxtMsg builds CMD_SEND_TXT_MSG.
func SendTxtMsg(txtType, attempt byte, ts uint32, prefix []byte, text string) ([]byte, error) {
	if len(text) == 0 {
		return nil, errors.New("empty message")
	}
	max := MaxTextLen
	if attempt > 3 {
		max -= 2
	}
	if len(text) > max {
		return nil, fmt.Errorf("message is %d bytes; the limit is %d", len(text), max)
	}
	if len(prefix) < 6 {
		return nil, errors.New("recipient prefix must be at least 6 bytes")
	}
	b := make([]byte, 13, 13+len(text))
	b[0] = CmdSendTxtMsg
	b[1] = txtType
	b[2] = attempt
	le.PutUint32(b[3:], ts)
	copy(b[7:13], prefix[:6])
	return append(b, text...), nil
}

// SendChannelTxtMsg builds CMD_SEND_CHANNEL_TXT_MSG. The firmware prefixes
// "<node name>: " and truncates to 160 bytes total.
func SendChannelTxtMsg(idx byte, ts uint32, text string) []byte {
	b := make([]byte, 7, 7+len(text))
	b[0] = CmdSendChannelTxtMsg
	b[1] = TxtPlain
	b[2] = idx
	le.PutUint32(b[3:], ts)
	return append(b, text...)
}

// SetRadioParams builds CMD_SET_RADIO_PARAMS. freqKHz e.g. 910525, bwHz e.g.
// 62500, sf 5..12, cr 5..8.
func SetRadioParams(freqKHz, bwHz uint32, sf, cr byte, repeat bool) []byte {
	b := make([]byte, 12)
	b[0] = CmdSetRadioParams
	le.PutUint32(b[1:], freqKHz)
	le.PutUint32(b[5:], bwHz)
	b[9] = sf
	b[10] = cr
	if repeat {
		b[11] = 1
	}
	return b
}

// SetTxPower builds CMD_SET_RADIO_TX_POWER.
func SetTxPower(dbm int8) []byte { return []byte{CmdSetRadioTxPower, byte(dbm)} }

// OtherParams mirrors CMD_SET_OTHER_PARAMS fields.
type OtherParams struct {
	ManualAddContacts bool  `json:"manual_add_contacts"`
	TelemetryBase     uint8 `json:"telemetry_base"` // 0 deny, 1 per-contact flags, 2 allow all
	TelemetryLoc      uint8 `json:"telemetry_loc"`
	TelemetryEnv      uint8 `json:"telemetry_env"`
	AdvertLocShare    bool  `json:"advert_loc_share"`
	MultiAcks         uint8 `json:"multi_acks"`
}

// SetOtherParams builds CMD_SET_OTHER_PARAMS with all fields.
func SetOtherParams(p OtherParams) []byte {
	b := make([]byte, 5)
	b[0] = CmdSetOtherParams
	if p.ManualAddContacts {
		b[1] = 1
	}
	b[2] = (p.TelemetryBase & 3) | (p.TelemetryLoc&3)<<2 | (p.TelemetryEnv&3)<<4
	if p.AdvertLocShare {
		b[3] = 1
	}
	b[4] = p.MultiAcks
	return b
}

// SetTuningParams builds CMD_SET_TUNING_PARAMS.
func SetTuningParams(rxDelayBase, airtimeFactor float64) []byte {
	b := make([]byte, 9)
	b[0] = CmdSetTuningParams
	le.PutUint32(b[1:], uint32(math.Round(rxDelayBase*1000)))   //nolint:gosec
	le.PutUint32(b[5:], uint32(math.Round(airtimeFactor*1000))) //nolint:gosec
	return b
}

// GetChannel builds CMD_GET_CHANNEL.
func GetChannel(idx byte) []byte { return []byte{CmdGetChannel, idx} }

// SetChannel builds CMD_SET_CHANNEL. An empty name and zero secret deletes.
func SetChannel(idx byte, name string, secret [16]byte) []byte {
	b := make([]byte, 50)
	b[0] = CmdSetChannel
	b[1] = idx
	copy(b[2:33], truncateUTF8(name, 31))
	copy(b[34:50], secret[:])
	return b
}

// SendTracePath builds CMD_SEND_TRACE_PATH. hashSize must be 1, 2, 4 or 8;
// hops are concatenated pubkey prefixes of that size.
func SendTracePath(tag, auth uint32, hashSize int, hops []byte) ([]byte, error) {
	var sz byte
	switch hashSize {
	case 1:
		sz = 0
	case 2:
		sz = 1
	case 4:
		sz = 2
	case 8:
		sz = 3
	default:
		return nil, fmt.Errorf("trace hash size must be 1, 2, 4 or 8, got %d", hashSize)
	}
	if len(hops) == 0 || len(hops)%hashSize != 0 || len(hops)/hashSize > 64 || len(hops) > MaxFrame-10 {
		return nil, errors.New("invalid trace path")
	}
	b := make([]byte, 10, 10+len(hops))
	b[0] = CmdSendTracePath
	le.PutUint32(b[1:], tag)
	le.PutUint32(b[5:], auth)
	b[9] = sz
	return append(b, hops...), nil
}

// SendLogin builds CMD_SEND_LOGIN (password truncated to 15 bytes by fw).
func SendLogin(pub [32]byte, password string) []byte {
	return append(WithKey(CmdSendLogin, pub), truncateUTF8(password, 15)...)
}

// SendBinaryReq builds CMD_SEND_BINARY_REQ.
func SendBinaryReq(pub [32]byte, data []byte) ([]byte, error) {
	if len(data) == 0 || len(data) > 168 {
		return nil, errors.New("binary request data must be 1..168 bytes")
	}
	return append(WithKey(CmdSendBinaryReq, pub), data...), nil
}

// SendAnonReq builds CMD_SEND_ANON_REQ.
func SendAnonReq(pub [32]byte, data []byte) []byte {
	return append(WithKey(CmdSendAnonReq, pub), data...)
}

// SendTelemetryReq builds the remote form of CMD_SEND_TELEMETRY_REQ.
func SendTelemetryReq(pub [32]byte) []byte {
	b := make([]byte, 36)
	b[0] = CmdSendTelemetryReq
	copy(b[4:], pub[:])
	return b
}

// SelfTelemetryReq builds the local form (radio's own telemetry).
func SelfTelemetryReq() []byte { return []byte{CmdSendTelemetryReq, 0, 0, 0} }

// SendPathDiscovery builds CMD_SEND_PATH_DISCOVERY_REQ.
func SendPathDiscovery(pub [32]byte) []byte {
	b := make([]byte, 34)
	b[0] = CmdSendPathDiscoveryReq
	copy(b[2:], pub[:])
	return b
}

// GetAdvertPath builds CMD_GET_ADVERT_PATH.
func GetAdvertPath(pub [32]byte) []byte {
	b := make([]byte, 34)
	b[0] = CmdGetAdvertPath
	copy(b[2:], pub[:])
	return b
}

// GetStats builds CMD_GET_STATS.
func GetStats(kind byte) []byte { return []byte{CmdGetStats, kind} }

// Reboot builds CMD_REBOOT.
func Reboot() []byte { return append([]byte{CmdReboot}, "reboot"...) }

// ImportPrivateKey builds CMD_IMPORT_PRIVATE_KEY.
func ImportPrivateKey(prv [64]byte) []byte { return append([]byte{CmdImportPrivateKey}, prv[:]...) }

// ImportContact builds CMD_IMPORT_CONTACT from a raw advert packet.
func ImportContact(raw []byte) []byte { return append([]byte{CmdImportContact}, raw...) }

// ExportContact builds CMD_EXPORT_CONTACT; nil pub exports self.
func ExportContact(pub *[32]byte) []byte {
	if pub == nil {
		return []byte{CmdExportContact}
	}
	return WithKey(CmdExportContact, *pub)
}

// SetPathHashMode builds CMD_SET_PATH_HASH_MODE (0..2).
func SetPathHashMode(mode byte) []byte { return []byte{CmdSetPathHashMode, 0, mode} }

// SetFloodScopeKey builds CMD_SET_FLOOD_SCOPE_KEY; nil key clears.
func SetFloodScopeKey(key *[16]byte) []byte {
	if key == nil {
		return []byte{CmdSetFloodScopeKey, 0}
	}
	return append([]byte{CmdSetFloodScopeKey, 0}, key[:]...)
}

// SetAutoaddConfig builds CMD_SET_AUTOADD_CONFIG.
func SetAutoaddConfig(cfg, maxHops byte) []byte { return []byte{CmdSetAutoaddConfig, cfg, maxHops} }

// SetDefaultFloodScope builds CMD_SET_DEFAULT_FLOOD_SCOPE: a 31-byte NUL
// padded name then the 16-byte scope key. An empty name builds the bare
// command, which clears the default scope. The caller keeps the name under 31
// bytes; longer names are truncated.
func SetDefaultFloodScope(name string, key [16]byte) []byte {
	if name == "" {
		return []byte{CmdSetDefaultFloodScope}
	}
	b := make([]byte, 1+31+16)
	b[0] = CmdSetDefaultFloodScope
	copy(b[1:32], name)
	copy(b[32:], key[:])
	return b
}

// SendControlData builds CMD_SEND_CONTROL_DATA.
func SendControlData(payload []byte) []byte { return append([]byte{CmdSendControlData}, payload...) }

// NodeDiscoverReq builds a NODE_DISCOVER_REQ control payload asking nodes
// whose type bit is set in typeFilter (bit n = ADV_TYPE n) to answer.
func NodeDiscoverReq(tag uint32, typeFilter byte, prefixOnly bool, since uint32) []byte {
	b := make([]byte, 10)
	b[0] = 0x80
	if prefixOnly {
		b[0] |= 1
	}
	b[1] = typeFilter
	le.PutUint32(b[2:], tag)
	le.PutUint32(b[6:], since)
	return b
}

// RunCLICommand builds CMD_RUN_CLI_COMMAND (companion's own CLI, fw v14+).
func RunCLICommand(cmd string) []byte { return append([]byte{CmdRunCLICommand}, cmd...) }

// SetCustomVar builds CMD_SET_CUSTOM_VAR.
func SetCustomVar(name, value string) []byte {
	return append([]byte{CmdSetCustomVar}, name+":"+value...)
}

// SetDevicePin builds CMD_SET_DEVICE_PIN.
func SetDevicePin(pin uint32) []byte {
	b := make([]byte, 5)
	b[0] = CmdSetDevicePin
	le.PutUint32(b[1:], pin)
	return b
}

// ---------------------------------------------------------------------------
// Binary request bodies (data for SendBinaryReq)

// NeighboursReq builds a REQ_TYPE_GET_NEIGHBOURS body.
func NeighboursReq(count byte, offset uint16, orderBy byte, prefixLen byte, nonce uint32) []byte {
	b := make([]byte, 11)
	b[0] = ReqGetNeighbours
	b[1] = 0
	b[2] = count
	le.PutUint16(b[3:], offset)
	b[5] = orderBy
	b[6] = prefixLen
	le.PutUint32(b[7:], nonce)
	return b
}

// AccessListReq builds a REQ_TYPE_GET_ACCESS_LIST body.
func AccessListReq() []byte { return []byte{ReqGetAccessList, 0, 0} }

// TelemetryReqBody builds a REQ_TYPE_GET_TELEMETRY_DATA body (all permitted).
func TelemetryReqBody() []byte { return []byte{ReqGetTelemetryData, 0, 0, 0, 0} }

// ---------------------------------------------------------------------------
// Decoders

// DeviceInfo is RESP_CODE_DEVICE_INFO.
type DeviceInfo struct {
	FirmwareVerCode int    `json:"firmware_ver_code"`
	MaxContacts     int    `json:"max_contacts"`
	MaxChannels     int    `json:"max_channels"`
	BLEPin          uint32 `json:"-"`
	BuildDate       string `json:"build_date"`
	Model           string `json:"model"`
	FirmwareVersion string `json:"firmware_version"`
	ClientRepeat    bool   `json:"client_repeat"`
	PathHashMode    int    `json:"path_hash_mode"`
}

// ParseDeviceInfo decodes RESP_CODE_DEVICE_INFO by length.
func ParseDeviceInfo(f []byte) (*DeviceInfo, error) {
	if len(f) < 2 || f[0] != RespDeviceInfo {
		return nil, ErrShort
	}
	d := &DeviceInfo{FirmwareVerCode: int(f[1])}
	if len(f) >= 80 {
		d.MaxContacts = int(f[2]) * 2
		d.MaxChannels = int(f[3])
		d.BLEPin = le.Uint32(f[4:8])
		d.BuildDate = cstr(f[8:20])
		d.Model = cstr(f[20:60])
		d.FirmwareVersion = cstr(f[60:80])
	}
	if len(f) >= 81 {
		d.ClientRepeat = f[80] != 0
	}
	if len(f) >= 82 {
		d.PathHashMode = int(f[81])
	}
	return d, nil
}

// SelfInfo is RESP_CODE_SELF_INFO.
type SelfInfo struct {
	AdvType        byte     `json:"adv_type"`
	TxPower        int8     `json:"tx_power"`
	MaxTxPower     int8     `json:"max_tx_power"`
	PublicKey      [32]byte `json:"-"`
	PublicKeyHex   string   `json:"public_key"`
	Lat            float64  `json:"lat"`
	Lon            float64  `json:"lon"`
	MultiAcks      uint8    `json:"multi_acks"`
	AdvertLocShare bool     `json:"advert_loc_share"`
	TelemetryBase  uint8    `json:"telemetry_base"`
	TelemetryLoc   uint8    `json:"telemetry_loc"`
	TelemetryEnv   uint8    `json:"telemetry_env"`
	ManualAdd      bool     `json:"manual_add_contacts"`
	FreqKHz        uint32   `json:"freq_khz"`
	BandwidthHz    uint32   `json:"bandwidth_hz"`
	SF             uint8    `json:"sf"`
	CR             uint8    `json:"cr"`
	Name           string   `json:"name"`
}

// ParseSelfInfo decodes RESP_CODE_SELF_INFO.
func ParseSelfInfo(f []byte) (*SelfInfo, error) {
	if len(f) < 58 || f[0] != RespSelfInfo {
		return nil, ErrShort
	}
	s := &SelfInfo{
		AdvType: f[1], TxPower: int8(f[2]), MaxTxPower: int8(f[3]), //nolint:gosec
		Lat:            float64(int32(le.Uint32(f[36:40]))) / 1e6, //nolint:gosec
		Lon:            float64(int32(le.Uint32(f[40:44]))) / 1e6, //nolint:gosec
		MultiAcks:      f[44],
		AdvertLocShare: f[45] == 1,
		TelemetryBase:  f[46] & 3,
		TelemetryLoc:   (f[46] >> 2) & 3,
		TelemetryEnv:   (f[46] >> 4) & 3,
		ManualAdd:      f[47]&1 == 1,
		FreqKHz:        le.Uint32(f[48:52]),
		BandwidthHz:    le.Uint32(f[52:56]),
		SF:             f[56],
		CR:             f[57],
		Name:           toValidUTF8(f[58:]),
	}
	copy(s.PublicKey[:], f[4:36])
	s.PublicKeyHex = hex.EncodeToString(s.PublicKey[:])
	return s, nil
}

// Contact is the 148-byte contact record.
type Contact struct {
	PublicKey  [32]byte
	Type       byte
	Flags      byte
	OutPathLen byte
	OutPath    []byte
	Name       string
	LastAdvert uint32
	Lat, Lon   float64
	LastMod    uint32
}

// ParseContact decodes RESP_CODE_CONTACT / PUSH_CODE_NEW_ADVERT.
func ParseContact(f []byte) (*Contact, error) {
	if len(f) < 132 {
		return nil, ErrShort
	}
	c := &Contact{Type: f[33], Flags: f[34], OutPathLen: f[35], Name: cstr(f[100:132])}
	copy(c.PublicKey[:], f[1:33])
	if n := PathByteLen(c.OutPathLen); n > 0 {
		c.OutPath = append([]byte(nil), f[36:36+n]...)
	}
	if len(f) >= 136 {
		c.LastAdvert = le.Uint32(f[132:136])
	}
	if len(f) >= 144 {
		c.Lat = float64(int32(le.Uint32(f[136:140]))) / 1e6 //nolint:gosec
		c.Lon = float64(int32(le.Uint32(f[140:144]))) / 1e6 //nolint:gosec
	}
	if len(f) >= 148 {
		c.LastMod = le.Uint32(f[144:148])
	}
	return c, nil
}

// EncodeContact builds CMD_ADD_UPDATE_CONTACT (always the full 148 bytes).
func EncodeContact(c *Contact) []byte {
	b := make([]byte, 148)
	b[0] = CmdAddUpdateContact
	copy(b[1:33], c.PublicKey[:])
	b[33] = c.Type
	b[34] = c.Flags
	b[35] = c.OutPathLen
	copy(b[36:100], c.OutPath)
	copy(b[100:131], truncateUTF8(c.Name, 31))
	le.PutUint32(b[132:], c.LastAdvert)
	le.PutUint32(b[136:], uint32(int32(c.Lat*1e6))) //nolint:gosec
	le.PutUint32(b[140:], uint32(int32(c.Lon*1e6))) //nolint:gosec
	le.PutUint32(b[144:], c.LastMod)
	return b
}

// Sent is RESP_CODE_SENT.
type Sent struct {
	Flood     bool
	Tag       uint32 // expected ack CRC, request tag, or trace tag
	TimeoutMS uint32
}

// ParseSent decodes RESP_CODE_SENT.
func ParseSent(f []byte) (*Sent, error) {
	if len(f) < 10 || f[0] != RespSent {
		return nil, ErrShort
	}
	return &Sent{Flood: f[1] == 1, Tag: le.Uint32(f[2:6]), TimeoutMS: le.Uint32(f[6:10])}, nil
}

// ContactMsg is a received direct message (any version).
type ContactMsg struct {
	SNR          *float64
	SenderPrefix []byte // 6 bytes
	PathLen      byte   // 0xFF = arrived direct
	TxtType      byte
	SenderTS     uint32
	AuthorPrefix []byte // 4 bytes, room-server posts only
	Text         string
}

// ParseContactMsg decodes RESP_CODE_CONTACT_MSG_RECV(_V3).
func ParseContactMsg(f []byte) (*ContactMsg, error) {
	var off int
	m := &ContactMsg{}
	switch {
	case len(f) >= 16 && f[0] == RespContactMsgRecvV3:
		snr := float64(int8(f[1])) / 4 //nolint:gosec
		m.SNR = &snr
		off = 4
	case len(f) >= 13 && f[0] == RespContactMsgRecv:
		off = 1
	default:
		return nil, ErrShort
	}
	m.SenderPrefix = append([]byte(nil), f[off:off+6]...)
	m.PathLen = f[off+6]
	m.TxtType = f[off+7]
	m.SenderTS = le.Uint32(f[off+8 : off+12])
	rest := f[off+12:]
	if m.TxtType == TxtSignedPlain {
		if len(rest) < 4 {
			return nil, ErrShort
		}
		m.AuthorPrefix = append([]byte(nil), rest[:4]...)
		rest = rest[4:]
	}
	m.Text = toValidUTF8(rest)
	return m, nil
}

// ChannelMsg is a received channel message.
type ChannelMsg struct {
	SNR      *float64
	Channel  byte
	PathLen  byte
	TxtType  byte
	SenderTS uint32
	Sender   string
	Text     string
}

// ParseChannelMsg decodes RESP_CODE_CHANNEL_MSG_RECV(_V3).
func ParseChannelMsg(f []byte) (*ChannelMsg, error) {
	m := &ChannelMsg{}
	var rest []byte
	switch {
	case len(f) >= 11 && f[0] == RespChannelMsgRecvV3:
		snr := float64(int8(f[1])) / 4 //nolint:gosec
		m.SNR = &snr
		m.Channel, m.PathLen, m.TxtType = f[4], f[5], f[6]
		m.SenderTS = le.Uint32(f[7:11])
		rest = f[11:]
	case len(f) >= 8 && f[0] == RespChannelMsgRecv:
		m.Channel, m.PathLen, m.TxtType = f[1], f[2], f[3]
		m.SenderTS = le.Uint32(f[4:8])
		rest = f[8:]
	default:
		return nil, ErrShort
	}
	m.Sender, m.Text = SplitChannelText(toValidUTF8(rest))
	return m, nil
}

// SplitChannelText splits "<sender>: <message>" on the first ": ".
func SplitChannelText(s string) (sender, text string) {
	if i := strings.Index(s, ": "); i >= 0 {
		return s[:i], s[i+2:]
	}
	return "", s
}

// ChannelInfo is RESP_CODE_CHANNEL_INFO.
type ChannelInfo struct {
	Index  byte
	Name   string
	Secret [16]byte
}

// Empty reports whether the slot is unconfigured.
func (c *ChannelInfo) Empty() bool { return c.Name == "" && c.Secret == [16]byte{} }

// ParseChannelInfo decodes RESP_CODE_CHANNEL_INFO.
func ParseChannelInfo(f []byte) (*ChannelInfo, error) {
	if len(f) < 50 || f[0] != RespChannelInfo {
		return nil, ErrShort
	}
	c := &ChannelInfo{Index: f[1], Name: cstr(f[2:34])}
	copy(c.Secret[:], f[34:50])
	return c, nil
}

// BattStorage is RESP_CODE_BATT_AND_STORAGE.
type BattStorage struct {
	BatteryMV      int `json:"battery_mv"`
	StorageUsedKB  int `json:"storage_used_kb"`
	StorageTotalKB int `json:"storage_total_kb"`
}

// ParseBattStorage decodes RESP_CODE_BATT_AND_STORAGE.
func ParseBattStorage(f []byte) (*BattStorage, error) {
	if len(f) < 3 || f[0] != RespBattAndStorage {
		return nil, ErrShort
	}
	b := &BattStorage{BatteryMV: int(le.Uint16(f[1:3]))}
	if len(f) >= 11 {
		b.StorageUsedKB = int(le.Uint32(f[3:7]))
		b.StorageTotalKB = int(le.Uint32(f[7:11]))
	}
	return b, nil
}

// CoreStats is STATS type 0.
type CoreStats struct {
	BatteryMV  int    `json:"battery_mv"`
	UptimeSecs uint32 `json:"uptime_secs"`
	ErrFlags   uint16 `json:"err_flags"`
	QueueLen   int    `json:"queue_len"`
}

// RadioStats is STATS type 1.
type RadioStats struct {
	NoiseFloor int     `json:"noise_floor"`
	LastRSSI   int     `json:"last_rssi"`
	LastSNR    float64 `json:"last_snr"`
	TxAirSecs  uint32  `json:"tx_air_secs"`
	RxAirSecs  uint32  `json:"rx_air_secs"`
}

// PacketStats is STATS type 2.
type PacketStats struct {
	Recv       uint32 `json:"recv"`
	Sent       uint32 `json:"sent"`
	SentFlood  uint32 `json:"sent_flood"`
	SentDirect uint32 `json:"sent_direct"`
	RecvFlood  uint32 `json:"recv_flood"`
	RecvDirect uint32 `json:"recv_direct"`
	RecvErrors uint32 `json:"recv_errors"`
}

// ParseStats decodes RESP_CODE_STATS into one of the three structs.
func ParseStats(f []byte) (any, error) {
	if len(f) < 2 || f[0] != RespStats {
		return nil, ErrShort
	}
	switch f[1] {
	case StatsCore:
		if len(f) < 11 {
			return nil, ErrShort
		}
		return &CoreStats{BatteryMV: int(le.Uint16(f[2:4])), UptimeSecs: le.Uint32(f[4:8]), ErrFlags: le.Uint16(f[8:10]), QueueLen: int(f[10])}, nil
	case StatsRadio:
		if len(f) < 14 {
			return nil, ErrShort
		}
		return &RadioStats{NoiseFloor: int(int16(le.Uint16(f[2:4]))), LastRSSI: int(int8(f[4])), LastSNR: float64(int8(f[5])) / 4, //nolint:gosec
			TxAirSecs: le.Uint32(f[6:10]), RxAirSecs: le.Uint32(f[10:14])}, nil
	case StatsPackets:
		if len(f) < 26 {
			return nil, ErrShort
		}
		p := &PacketStats{Recv: le.Uint32(f[2:6]), Sent: le.Uint32(f[6:10]), SentFlood: le.Uint32(f[10:14]), SentDirect: le.Uint32(f[14:18]),
			RecvFlood: le.Uint32(f[18:22]), RecvDirect: le.Uint32(f[22:26])}
		if len(f) >= 30 {
			p.RecvErrors = le.Uint32(f[26:30])
		}
		return p, nil
	}
	return nil, fmt.Errorf("unknown stats type %d", f[1])
}

// TraceData is PUSH_CODE_TRACE_DATA.
type TraceData struct {
	Tag      uint32    `json:"tag"`
	AuthCode uint32    `json:"auth_code"`
	HashSize int       `json:"hash_size"`
	Hops     []string  `json:"hops"`
	SNRs     []float64 `json:"snrs"` // per hop as measured by each repeater, then final hop (us)
}

// ParseTraceData decodes PUSH_CODE_TRACE_DATA.
func ParseTraceData(f []byte) (*TraceData, error) {
	if len(f) < 12 || f[0] != PushTraceData {
		return nil, ErrShort
	}
	n := int(f[2])
	sz := 1 << (f[3] & 3)
	t := &TraceData{Tag: le.Uint32(f[4:8]), AuthCode: le.Uint32(f[8:12]), HashSize: sz}
	if len(f) < 12+n {
		return nil, ErrShort
	}
	t.Hops = SplitPath(f[12:12+n], sz)
	h := n / sz
	for i := 0; i < h+1 && 12+n+i < len(f); i++ {
		t.SNRs = append(t.SNRs, float64(int8(f[12+n+i]))/4) //nolint:gosec
	}
	return t, nil
}

// PathDiscovery is PUSH_CODE_PATH_DISCOVERY_RESPONSE.
type PathDiscovery struct {
	Prefix     []byte
	OutPathLen byte
	OutPath    []byte
	InPathLen  byte
	InPath     []byte
}

// ParsePathDiscovery decodes PUSH_CODE_PATH_DISCOVERY_RESPONSE.
func ParsePathDiscovery(f []byte) (*PathDiscovery, error) {
	if len(f) < 10 || f[0] != PushPathDiscoveryResponse {
		return nil, ErrShort
	}
	p := &PathDiscovery{Prefix: append([]byte(nil), f[2:8]...), OutPathLen: f[8]}
	k := PathByteLen(p.OutPathLen)
	if k < 0 {
		k = 0
	}
	if len(f) < 10+k {
		return nil, ErrShort
	}
	p.OutPath = append([]byte(nil), f[9:9+k]...)
	p.InPathLen = f[9+k]
	m := PathByteLen(p.InPathLen)
	if m > 0 && len(f) >= 10+k+m {
		p.InPath = append([]byte(nil), f[10+k:10+k+m]...)
	}
	return p, nil
}

// LoginResult is PUSH_CODE_LOGIN_SUCCESS / FAIL.
type LoginResult struct {
	OK          bool
	Prefix      []byte
	IsAdmin     bool
	Permissions byte // ACL byte; role = perms & 3
	ServerTS    uint32
	FwLevel     int
	HasACL      bool
}

// ParseLogin decodes the login pushes.
func ParseLogin(f []byte) (*LoginResult, error) {
	if len(f) < 8 || (f[0] != PushLoginSuccess && f[0] != PushLoginFail) {
		return nil, ErrShort
	}
	r := &LoginResult{OK: f[0] == PushLoginSuccess, Prefix: append([]byte(nil), f[2:8]...), IsAdmin: f[1] == 1}
	if len(f) >= 12 {
		r.ServerTS = le.Uint32(f[8:12])
	}
	if len(f) >= 13 {
		r.Permissions = f[12]
		r.HasACL = true
		r.IsAdmin = f[12]&3 == 3
	}
	if len(f) >= 14 {
		r.FwLevel = int(f[13])
	}
	return r, nil
}

// PrefixedPush is the common [code][0][prefix 6][body] layout of
// STATUS_RESPONSE and TELEMETRY_RESPONSE.
type PrefixedPush struct {
	Prefix []byte
	Body   []byte
}

// ParsePrefixed decodes a prefix-carrying push.
func ParsePrefixed(f []byte) (*PrefixedPush, error) {
	if len(f) < 8 {
		return nil, ErrShort
	}
	return &PrefixedPush{Prefix: append([]byte(nil), f[2:8]...), Body: append([]byte(nil), f[8:]...)}, nil
}

// BinaryResponse is PUSH_CODE_BINARY_RESPONSE.
type BinaryResponse struct {
	Tag  uint32
	Body []byte
}

// ParseBinaryResponse decodes PUSH_CODE_BINARY_RESPONSE.
func ParseBinaryResponse(f []byte) (*BinaryResponse, error) {
	if len(f) < 6 || f[0] != PushBinaryResponse {
		return nil, ErrShort
	}
	return &BinaryResponse{Tag: le.Uint32(f[2:6]), Body: append([]byte(nil), f[6:]...)}, nil
}

// LogRx is PUSH_CODE_LOG_RX_DATA: a raw over-the-air packet.
type LogRx struct {
	SNR  float64
	RSSI int
	Raw  []byte
}

// ParseLogRx decodes PUSH_CODE_LOG_RX_DATA.
func ParseLogRx(f []byte) (*LogRx, error) {
	if len(f) < 4 || f[0] != PushLogRxData {
		return nil, ErrShort
	}
	return &LogRx{SNR: float64(int8(f[1])) / 4, RSSI: int(int8(f[2])), Raw: append([]byte(nil), f[3:]...)}, nil //nolint:gosec
}

// SendConfirmed is PUSH_CODE_SEND_CONFIRMED.
type SendConfirmed struct {
	AckCRC uint32
	RTTMS  uint32
}

// ParseSendConfirmed decodes PUSH_CODE_SEND_CONFIRMED.
func ParseSendConfirmed(f []byte) (*SendConfirmed, error) {
	if len(f) < 9 || f[0] != PushSendConfirmed {
		return nil, ErrShort
	}
	return &SendConfirmed{AckCRC: le.Uint32(f[1:5]), RTTMS: le.Uint32(f[5:9])}, nil
}

// ControlData is PUSH_CODE_CONTROL_DATA.
type ControlData struct {
	SNR     float64
	RSSI    int
	PathLen byte
	Payload []byte
}

// ParseControlData decodes PUSH_CODE_CONTROL_DATA.
func ParseControlData(f []byte) (*ControlData, error) {
	if len(f) < 5 || f[0] != PushControlData {
		return nil, ErrShort
	}
	return &ControlData{SNR: float64(int8(f[1])) / 4, RSSI: int(int8(f[2])), PathLen: f[3], Payload: append([]byte(nil), f[4:]...)}, nil //nolint:gosec
}

// DiscoverResp is a NODE_DISCOVER_RESP control payload.
type DiscoverResp struct {
	NodeType byte    `json:"node_type"`
	SNR      float64 `json:"snr"` // as heard by the responder
	Tag      uint32  `json:"tag"`
	Key      string  `json:"key"` // hex, 8 or 32 bytes
}

// ParseDiscoverResp decodes a NODE_DISCOVER_RESP control payload.
func ParseDiscoverResp(p []byte) (*DiscoverResp, error) {
	if len(p) < 6+8 || p[0]&0xF0 != 0x90 {
		return nil, ErrShort
	}
	return &DiscoverResp{NodeType: p[0] & 0x0F, SNR: float64(int8(p[1])) / 4, Tag: le.Uint32(p[2:6]), Key: hex.EncodeToString(p[6:])}, nil //nolint:gosec
}

// AdvertPath is RESP_CODE_ADVERT_PATH.
type AdvertPath struct {
	RecvTS  uint32
	PathLen byte
	Path    []byte
}

// ParseAdvertPath decodes RESP_CODE_ADVERT_PATH.
func ParseAdvertPath(f []byte) (*AdvertPath, error) {
	if len(f) < 6 || f[0] != RespAdvertPath {
		return nil, ErrShort
	}
	a := &AdvertPath{RecvTS: le.Uint32(f[1:5]), PathLen: f[5]}
	if n := PathByteLen(a.PathLen); n > 0 && len(f) >= 6+n {
		a.Path = append([]byte(nil), f[6:6+n]...)
	}
	return a, nil
}

// AdvertPathView is the API shape of an AdvertPath.
type AdvertPathView struct {
	RecvTS   uint32   `json:"recv_ts"`
	HashSize int      `json:"hash_size"`
	Hops     []string `json:"hops"`
}

// View returns the advert path with its hops as hex hashes; a direct advert
// has no hops.
func (a *AdvertPath) View() AdvertPathView {
	size := PathHashSize(a.PathLen)
	hops := SplitPath(a.Path, size)
	if hops == nil {
		hops = []string{}
	}
	return AdvertPathView{RecvTS: a.RecvTS, HashSize: size, Hops: hops}
}

// TuningParams is RESP_CODE_TUNING_PARAMS.
type TuningParams struct {
	RxDelayBase   float64 `json:"rx_delay_base"`
	AirtimeFactor float64 `json:"airtime_factor"`
}

// ParseTuningParams decodes RESP_CODE_TUNING_PARAMS.
func ParseTuningParams(f []byte) (*TuningParams, error) {
	if len(f) < 9 || f[0] != RespTuningParams {
		return nil, ErrShort
	}
	return &TuningParams{RxDelayBase: float64(le.Uint32(f[1:5])) / 1000, AirtimeFactor: float64(le.Uint32(f[5:9])) / 1000}, nil
}

// ParseCustomVars decodes RESP_CODE_CUSTOM_VARS into a map.
func ParseCustomVars(f []byte) map[string]string {
	out := map[string]string{}
	if len(f) < 1 {
		return out
	}
	for _, kv := range strings.Split(string(f[1:]), ",") {
		if k, v, ok := strings.Cut(kv, ":"); ok {
			out[k] = v
		}
	}
	return out
}

// FreqRange is one frequency range, in kHz, the firmware allows client repeat
// on.
type FreqRange struct {
	LowKHz  uint32 `json:"low_khz"`
	HighKHz uint32 `json:"high_khz"`
}

// ParseAllowedRepeatFreq decodes RESP_ALLOWED_REPEAT_FREQ: pairs of
// little-endian uint32 lower and upper frequencies in kHz. A trailing partial
// pair is ignored.
func ParseAllowedRepeatFreq(f []byte) ([]FreqRange, error) {
	if len(f) < 1 || f[0] != RespAllowedRepeatFreq {
		return nil, ErrShort
	}
	out := []FreqRange{}
	for b := f[1:]; len(b) >= 8; b = b[8:] {
		out = append(out, FreqRange{LowKHz: le.Uint32(b[0:4]), HighKHz: le.Uint32(b[4:8])})
	}
	return out, nil
}

// FreqAllowed reports whether freqKHz lies inside one of the ranges, bounds
// included, as the firmware's isValidClientRepeatFreq does.
func FreqAllowed(ranges []FreqRange, freqKHz uint32) bool {
	for _, r := range ranges {
		if freqKHz >= r.LowKHz && freqKHz <= r.HighKHz {
			return true
		}
	}
	return false
}

// AutoaddConfig is RESP_CODE_AUTOADD_CONFIG.
type AutoaddConfig struct {
	Config  byte `json:"config"`
	MaxHops byte `json:"max_hops"`
}
