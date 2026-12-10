// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

// Package protocol encodes and decodes MeshCore companion-radio frames
// (firmware v1.19 / FIRMWARE_VER_CODE 14). It is pure: no I/O, no clocks.
//
// All multi-byte integers are little-endian. SNR is i8 = dB*4. Lat/lon are
// i32 = degrees*1e6. Frames are at most 176 bytes including the code byte.
package protocol

// Command codes (app → radio).
const (
	CmdAppStart             byte = 0x01
	CmdSendTxtMsg           byte = 0x02
	CmdSendChannelTxtMsg    byte = 0x03
	CmdGetContacts          byte = 0x04
	CmdGetDeviceTime        byte = 0x05
	CmdSetDeviceTime        byte = 0x06
	CmdSendSelfAdvert       byte = 0x07
	CmdSetAdvertName        byte = 0x08
	CmdAddUpdateContact     byte = 0x09
	CmdSyncNextMessage      byte = 0x0A
	CmdSetRadioParams       byte = 0x0B
	CmdSetRadioTxPower      byte = 0x0C
	CmdResetPath            byte = 0x0D
	CmdSetAdvertLatLon      byte = 0x0E
	CmdRemoveContact        byte = 0x0F
	CmdShareContact         byte = 0x10
	CmdExportContact        byte = 0x11
	CmdImportContact        byte = 0x12
	CmdReboot               byte = 0x13
	CmdGetBattAndStorage    byte = 0x14
	CmdSetTuningParams      byte = 0x15
	CmdDeviceQuery          byte = 0x16
	CmdExportPrivateKey     byte = 0x17
	CmdImportPrivateKey     byte = 0x18
	CmdSendRawData          byte = 0x19
	CmdSendLogin            byte = 0x1A
	CmdSendStatusReq        byte = 0x1B
	CmdHasConnection        byte = 0x1C
	CmdLogout               byte = 0x1D
	CmdGetContactByKey      byte = 0x1E
	CmdGetChannel           byte = 0x1F
	CmdSetChannel           byte = 0x20
	CmdSignStart            byte = 0x21
	CmdSignData             byte = 0x22
	CmdSignFinish           byte = 0x23
	CmdSendTracePath        byte = 0x24
	CmdSetDevicePin         byte = 0x25
	CmdSetOtherParams       byte = 0x26
	CmdSendTelemetryReq     byte = 0x27
	CmdGetCustomVars        byte = 0x28
	CmdSetCustomVar         byte = 0x29
	CmdGetAdvertPath        byte = 0x2A
	CmdGetTuningParams      byte = 0x2B
	CmdSendBinaryReq        byte = 0x32
	CmdFactoryReset         byte = 0x33
	CmdSendPathDiscoveryReq byte = 0x34
	CmdSetFloodScopeKey     byte = 0x36
	CmdSendControlData      byte = 0x37
	CmdGetStats             byte = 0x38
	CmdSendAnonReq          byte = 0x39
	CmdSetAutoaddConfig     byte = 0x3A
	CmdGetAutoaddConfig     byte = 0x3B
	CmdGetAllowedRepeatFreq byte = 0x3C
	CmdSetPathHashMode      byte = 0x3D
	CmdSendChannelData      byte = 0x3E
	CmdSetDefaultFloodScope byte = 0x3F
	CmdGetDefaultFloodScope byte = 0x40
	CmdSendRawPacket        byte = 0x41
	CmdRunCLICommand        byte = 0x42
)

// Response codes (radio → app, replies to commands; < 0x80).
const (
	RespOK                byte = 0x00
	RespErr               byte = 0x01
	RespContactsStart     byte = 0x02
	RespContact           byte = 0x03
	RespEndOfContacts     byte = 0x04
	RespSelfInfo          byte = 0x05
	RespSent              byte = 0x06
	RespContactMsgRecv    byte = 0x07
	RespChannelMsgRecv    byte = 0x08
	RespCurrTime          byte = 0x09
	RespNoMoreMessages    byte = 0x0A
	RespExportContact     byte = 0x0B
	RespBattAndStorage    byte = 0x0C
	RespDeviceInfo        byte = 0x0D
	RespPrivateKey        byte = 0x0E
	RespDisabled          byte = 0x0F
	RespContactMsgRecvV3  byte = 0x10
	RespChannelMsgRecvV3  byte = 0x11
	RespChannelInfo       byte = 0x12
	RespSignStart         byte = 0x13
	RespSignature         byte = 0x14
	RespCustomVars        byte = 0x15
	RespAdvertPath        byte = 0x16
	RespTuningParams      byte = 0x17
	RespStats             byte = 0x18
	RespAutoaddConfig     byte = 0x19
	RespAllowedRepeatFreq byte = 0x1A
	RespChannelDataRecv   byte = 0x1B
	RespDefaultFloodScope byte = 0x1C
	RespCLIReply          byte = 0x1D
)

// Push codes (radio → app, unsolicited; >= 0x80).
const (
	PushAdvert                byte = 0x80
	PushPathUpdated           byte = 0x81
	PushSendConfirmed         byte = 0x82
	PushMsgWaiting            byte = 0x83
	PushRawData               byte = 0x84
	PushLoginSuccess          byte = 0x85
	PushLoginFail             byte = 0x86
	PushStatusResponse        byte = 0x87
	PushLogRxData             byte = 0x88
	PushTraceData             byte = 0x89
	PushNewAdvert             byte = 0x8A
	PushTelemetryResponse     byte = 0x8B
	PushBinaryResponse        byte = 0x8C
	PushPathDiscoveryResponse byte = 0x8D
	PushControlData           byte = 0x8E
	PushContactDeleted        byte = 0x8F
	PushContactsFull          byte = 0x90
)

// IsPush reports whether a frame code is an unsolicited push.
func IsPush(code byte) bool { return code >= 0x80 }

// Error codes carried in RespErr frames.
const (
	ErrUnsupportedCmd byte = 1
	ErrNotFound       byte = 2
	ErrTableFull      byte = 3
	ErrBadState       byte = 4
	ErrFileIO         byte = 5
	ErrIllegalArg     byte = 6
)

// Advert / contact types.
const (
	AdvTypeNone     byte = 0
	AdvTypeChat     byte = 1
	AdvTypeRepeater byte = 2
	AdvTypeRoom     byte = 3
	AdvTypeSensor   byte = 4
)

// AdvTypeName returns a lowercase name for a contact type.
func AdvTypeName(t byte) string {
	switch t {
	case AdvTypeChat:
		return "chat"
	case AdvTypeRepeater:
		return "repeater"
	case AdvTypeRoom:
		return "room"
	case AdvTypeSensor:
		return "sensor"
	}
	return "unknown"
}

// Contact flags.
const (
	ContactFlagFavorite  byte = 0x01
	ContactFlagTelemBase byte = 0x02
	ContactFlagTelemLoc  byte = 0x04
	ContactFlagTelemEnv  byte = 0x08
	ContactFlagRemoteCLI byte = 0x10
)

// Text types.
const (
	TxtPlain       byte = 0
	TxtCLIData     byte = 1
	TxtSignedPlain byte = 2
	TxtCLICommand  byte = 3
)

// Stats types for CmdGetStats.
const (
	StatsCore    byte = 0
	StatsRadio   byte = 1
	StatsPackets byte = 2
)

// OutPathUnknown is the out_path_len sentinel meaning "flood".
const OutPathUnknown byte = 0xFF

// MaxFrame is the firmware MAX_FRAME_SIZE.
const MaxFrame = 176

// MaxTextLen is the maximum DM text length in bytes.
const MaxTextLen = 160

// PublicChannelSecret is the well-known key of the default "Public" channel.
var PublicChannelSecret = [16]byte{0x8b, 0x33, 0x87, 0xe9, 0xc5, 0xcd, 0xea, 0x6a, 0xc9, 0xe5, 0xed, 0xba, 0xa1, 0x15, 0xcd, 0x72}

// Binary request types (first byte of CmdSendBinaryReq data).
const (
	ReqGetStatus        byte = 0x01
	ReqKeepAlive        byte = 0x02
	ReqGetTelemetryData byte = 0x03
	ReqGetAvgMinMax     byte = 0x04
	ReqGetAccessList    byte = 0x05
	ReqGetNeighbours    byte = 0x06
	ReqGetOwnerInfo     byte = 0x07
)
