// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package sim

import (
	"bytes"
	"encoding/binary"
	"io"
	"strconv"
	"strings"
	"time"

	"github.com/vavallee/hoplight/internal/meshcore/packet"
	"github.com/vavallee/hoplight/internal/meshcore/protocol"
)

var le = binary.LittleEndian

func okFrame() []byte           { return []byte{protocol.RespOK} }
func errFrame(code byte) []byte { return []byte{protocol.RespErr, code} }

func appendFixed(b []byte, s string, n int) []byte {
	out := make([]byte, n)
	copy(out, s)
	if n > 0 && len(s) >= n {
		out[n-1] = 0 // keep NUL termination like strzcpy
	}
	return append(b, out...)
}

func appendI32(b []byte, v float64) []byte {
	return le.AppendUint32(b, uint32(int32(v*1e6))) //nolint:gosec // two's complement intended
}

func boolByte(v bool) byte {
	if v {
		return 1
	}
	return 0
}

// cstring returns b up to the first NUL.
func cstring(b []byte) string {
	if i := bytes.IndexByte(b, 0); i >= 0 {
		b = b[:i]
	}
	return string(b)
}

func (r *Radio) deviceInfo() []byte {
	b := []byte{protocol.RespDeviceInfo, fwVerCode, maxContacts / 2, maxChannels}
	b = le.AppendUint32(b, r.prefs.blePin)
	b = appendFixed(b, fwBuildDate, 12)
	b = appendFixed(b, deviceModel, 40)
	b = appendFixed(b, fwVersion, 20)
	return append(b, boolByte(r.prefs.clientRepeat), r.prefs.pathHashMode)
}

func (r *Radio) selfInfo() []byte {
	p := &r.prefs
	b := []byte{protocol.RespSelfInfo, protocol.AdvTypeChat, byte(p.txPower), maxTxPower}
	b = append(b, r.self.pub[:]...)
	b = appendI32(b, p.lat)
	b = appendI32(b, p.lon)
	b = append(b, p.multiAcks, p.advertLoc, p.telemetry, p.manualAdd)
	b = le.AppendUint32(b, p.freqKHz)
	b = le.AppendUint32(b, p.bwHz)
	b = append(b, p.sf, p.cr)
	return append(b, p.name...)
}

func contactFrame(code byte, c *storedContact) []byte {
	f := protocol.EncodeContact(&protocol.Contact{PublicKey: c.pub, Type: c.typ, Flags: c.flags, OutPathLen: c.outPathLen, OutPath: c.outPath,
		Name: c.name, LastAdvert: c.lastAdvert, Lat: c.lat, Lon: c.lon, LastMod: c.lastMod})
	f[0] = code
	return f
}

func sentFrame(flood bool, tag, timeoutMS uint32) []byte {
	b := []byte{protocol.RespSent, boolByte(flood)}
	b = le.AppendUint32(b, tag)
	return le.AppendUint32(b, timeoutMS)
}

// estTimeout mimics the firmware's suggested timeout for a request.
func estTimeout(flood bool, hops int) uint32 {
	if flood {
		return uint32(1500 + 400*hops) //nolint:gosec // small
	}
	return uint32(400 + 450*hops) //nolint:gosec
}

// handle processes one command frame from the app.
func (r *Radio) handle(c *conn, f []byte) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if c.isClosed() || r.conn != c {
		return
	}
	n := len(f)
	p := &r.prefs
	switch f[0] {
	case protocol.CmdDeviceQuery:
		if n < 2 {
			break
		}
		r.appVer = f[1]
		c.send(r.deviceInfo())
		return
	case protocol.CmdAppStart:
		if n < 8 {
			break
		}
		r.signing = false
		c.send(r.selfInfo())
		return
	case protocol.CmdGetDeviceTime:
		c.send(le.AppendUint32([]byte{protocol.RespCurrTime}, r.deviceNow()))
		return
	case protocol.CmdSetDeviceTime:
		if n < 5 {
			break
		}
		secs := le.Uint32(f[1:5])
		if secs >= r.deviceNow() {
			r.clockOff = int64(secs) - time.Now().Unix()
			c.send(okFrame())
		} else {
			c.send(errFrame(protocol.ErrIllegalArg))
		}
		return
	case protocol.CmdGetBattAndStorage:
		b := le.AppendUint16([]byte{protocol.RespBattAndStorage}, r.battMV())
		b = le.AppendUint32(b, uint32(64+len(r.contacts)/2+len(r.queue))) //nolint:gosec
		c.send(le.AppendUint32(b, 1472))
		return
	case protocol.CmdGetContacts:
		var since uint32
		if n >= 5 {
			since = le.Uint32(f[1:5])
		}
		c.send(le.AppendUint32([]byte{protocol.RespContactsStart}, uint32(len(r.contacts)))) //nolint:gosec
		var mostRecent uint32
		for _, ct := range r.contacts {
			if ct.lastMod > since {
				c.send(contactFrame(protocol.RespContact, ct))
				mostRecent = max(mostRecent, ct.lastMod)
			}
		}
		c.send(le.AppendUint32([]byte{protocol.RespEndOfContacts}, mostRecent))
		return
	case protocol.CmdGetContactByKey:
		if n < 33 {
			break
		}
		if ct := r.findContact(f[1:33]); ct != nil {
			c.send(contactFrame(protocol.RespContact, ct))
		} else {
			c.send(errFrame(protocol.ErrNotFound))
		}
		return
	case protocol.CmdAddUpdateContact:
		if n < 36 {
			break
		}
		r.addUpdateContact(c, f)
		return
	case protocol.CmdRemoveContact:
		var pub [32]byte
		copy(pub[:], f[1:])
		if n >= 33 && r.removeContact(pub) {
			delete(r.sessions, pub)
			c.send(okFrame())
		} else {
			c.send(errFrame(protocol.ErrNotFound))
		}
		return
	case protocol.CmdResetPath:
		if n < 33 {
			break
		}
		if ct := r.findContact(f[1:33]); ct != nil {
			ct.outPathLen, ct.outPath = protocol.OutPathUnknown, nil
			c.send(okFrame())
		} else {
			c.send(errFrame(protocol.ErrNotFound))
		}
		return
	case protocol.CmdShareContact:
		if n >= 33 && r.findContact(f[1:33]) != nil {
			r.countTx(true)
			c.send(okFrame())
		} else {
			c.send(errFrame(protocol.ErrNotFound))
		}
		return
	case protocol.CmdExportContact:
		if n < 33 {
			raw := r.advertPacket(r.self, protocol.AdvTypeChat, p.name, p.lat, p.lon, p.advertLoc != 0, r.deviceNow(), nil)
			c.send(append([]byte{protocol.RespExportContact}, raw...))
			return
		}
		var pub [32]byte
		copy(pub[:], f[1:33])
		nd := r.w.byPub(pub)
		if r.findContact(pub[:]) == nil || nd == nil {
			c.send(errFrame(protocol.ErrNotFound))
			return
		}
		raw := r.advertPacket(nd.id, nd.typ, nd.name, nd.lat, nd.lon, nd.shareLoc, uint32(int64(nd.advertAt)+nd.skew), nil) //nolint:gosec
		c.send(append([]byte{protocol.RespExportContact}, raw...))
		return
	case protocol.CmdImportContact:
		if n <= 2+32+64 {
			break
		}
		if r.importContact(f[1:]) {
			c.send(okFrame())
		} else {
			c.send(errFrame(protocol.ErrIllegalArg))
		}
		return
	case protocol.CmdGetAdvertPath:
		if n < 34 {
			break
		}
		r.advertPath(c, f[2:34])
		return
	case protocol.CmdSyncNextMessage:
		if len(r.queue) == 0 {
			c.send([]byte{protocol.RespNoMoreMessages})
			return
		}
		m := r.queue[0]
		r.queue[0] = nil
		r.queue = r.queue[1:]
		c.send(m)
		return
	case protocol.CmdSendSelfAdvert:
		r.countTx(n >= 2 && f[1] == 1)
		c.send(okFrame())
		return
	case protocol.CmdSetAdvertName:
		if n < 2 {
			break
		}
		name := cstring(f[1:])
		if len(name) > 31 {
			name = name[:31]
		}
		p.name = name
		r.w.nodes[0].name = name
		c.send(okFrame())
		return
	case protocol.CmdSetAdvertLatLon:
		if n < 9 {
			break
		}
		lat, lon := int32(le.Uint32(f[1:5])), int32(le.Uint32(f[5:9])) //nolint:gosec
		if lat > 90e6 || lat < -90e6 || lon > 180e6 || lon < -180e6 {
			c.send(errFrame(protocol.ErrIllegalArg))
			return
		}
		p.lat, p.lon = float64(lat)/1e6, float64(lon)/1e6
		c.send(okFrame())
		return
	case protocol.CmdSetRadioParams:
		if n < 11 {
			break
		}
		freq, bw, sf, cr := le.Uint32(f[1:5]), le.Uint32(f[5:9]), f[9], f[10]
		repeat := n > 11 && f[11] != 0
		if repeat && (freq < 902000 || freq > 928000) && (freq < 869400 || freq > 869650) {
			c.send(errFrame(protocol.ErrIllegalArg))
			return
		}
		if freq < 150000 || freq > 2500000 || sf < 5 || sf > 12 || cr < 5 || cr > 8 || bw < 7000 || bw > 500000 {
			c.send(errFrame(protocol.ErrIllegalArg))
			return
		}
		p.freqKHz, p.bwHz, p.sf, p.cr, p.clientRepeat = freq, bw, sf, cr, repeat
		c.send(okFrame())
		return
	case protocol.CmdSetRadioTxPower:
		if n < 2 {
			break
		}
		pw := int8(f[1]) //nolint:gosec
		if pw < -9 || pw > maxTxPower {
			c.send(errFrame(protocol.ErrIllegalArg))
			return
		}
		p.txPower = pw
		c.send(okFrame())
		return
	case protocol.CmdSetOtherParams:
		if n < 2 {
			break
		}
		p.manualAdd = f[1]
		if n >= 3 {
			p.telemetry = f[2] & 0x3F
		}
		if n >= 4 {
			p.advertLoc = f[3]
		}
		if n >= 5 {
			p.multiAcks = f[4]
		}
		c.send(okFrame())
		return
	case protocol.CmdSetTuningParams:
		if n < 9 {
			break
		}
		p.rxDelayBase, p.airtimeFactor = le.Uint32(f[1:5]), le.Uint32(f[5:9])
		c.send(okFrame())
		return
	case protocol.CmdGetTuningParams:
		b := le.AppendUint32([]byte{protocol.RespTuningParams}, p.rxDelayBase)
		c.send(le.AppendUint32(b, p.airtimeFactor))
		return
	case protocol.CmdSetPathHashMode:
		if n < 3 || f[1] != 0 {
			break
		}
		if f[2] >= 3 {
			c.send(errFrame(protocol.ErrIllegalArg))
			return
		}
		p.pathHashMode = f[2]
		c.send(okFrame())
		return
	case protocol.CmdSetDevicePin:
		if n < 5 {
			break
		}
		pin := le.Uint32(f[1:5])
		if pin != 0 && (pin < 100000 || pin > 999999) {
			c.send(errFrame(protocol.ErrIllegalArg))
			return
		}
		p.blePin = pin
		c.send(okFrame())
		return
	case protocol.CmdGetCustomVars:
		parts := make([]string, 0, len(r.vars))
		for _, kv := range r.vars {
			parts = append(parts, kv[0]+":"+kv[1])
		}
		c.send(append([]byte{protocol.RespCustomVars}, strings.Join(parts, ",")...))
		return
	case protocol.CmdSetCustomVar:
		if n < 4 {
			break
		}
		k, v, ok := strings.Cut(cstring(f[1:]), ":")
		if ok {
			for i := range r.vars {
				if r.vars[i][0] == k {
					r.vars[i][1] = v
					c.send(okFrame())
					return
				}
			}
		}
		c.send(errFrame(protocol.ErrIllegalArg))
		return
	case protocol.CmdGetAutoaddConfig:
		c.send([]byte{protocol.RespAutoaddConfig, p.autoaddConfig, p.autoaddMaxHops})
		return
	case protocol.CmdSetAutoaddConfig:
		if n < 2 {
			break
		}
		p.autoaddConfig = f[1]
		if n >= 3 {
			p.autoaddMaxHops = min(f[2], 64)
		}
		c.send(okFrame())
		return
	case protocol.CmdGetDefaultFloodScope:
		if p.scopeName == "" {
			c.send([]byte{protocol.RespDefaultFloodScope})
			return
		}
		b := appendFixed([]byte{protocol.RespDefaultFloodScope}, p.scopeName, 31)
		c.send(append(b, p.scopeKey[:]...))
		return
	case protocol.CmdSetDefaultFloodScope:
		if n >= 1+31+16 {
			name := cstring(f[1:32])
			if len(name) == 0 || len(name) >= 31 {
				c.send(errFrame(protocol.ErrIllegalArg))
				return
			}
			p.scopeName = name
			copy(p.scopeKey[:], f[32:48])
		} else {
			p.scopeName, p.scopeKey = "", [16]byte{}
		}
		c.send(okFrame())
		return
	case protocol.CmdSetFloodScopeKey:
		if n < 2 || f[1] > 1 {
			break
		}
		c.send(okFrame())
		return
	case protocol.CmdGetAllowedRepeatFreq:
		b := []byte{protocol.RespAllowedRepeatFreq}
		for _, rg := range [][2]uint32{{902000, 928000}, {869400, 869650}} {
			b = le.AppendUint32(b, rg[0])
			b = le.AppendUint32(b, rg[1])
		}
		c.send(b)
		return
	case protocol.CmdGetChannel:
		if n < 2 {
			break
		}
		idx := int(f[1])
		if idx >= maxChannels {
			c.send(errFrame(protocol.ErrNotFound))
			return
		}
		ch := r.channels[idx]
		b := appendFixed([]byte{protocol.RespChannelInfo, f[1]}, ch.name, 32)
		c.send(append(b, ch.secret[:]...))
		return
	case protocol.CmdSetChannel:
		if n >= 2+32+32 {
			c.send(errFrame(protocol.ErrUnsupportedCmd))
			return
		}
		if n < 2+32+16 {
			break
		}
		idx := int(f[1])
		if idx >= maxChannels {
			c.send(errFrame(protocol.ErrNotFound))
			return
		}
		var sec [16]byte
		copy(sec[:], f[34:50])
		name := cstring(f[2:34])
		if len(name) > 31 {
			name = name[:31]
		}
		r.channels[idx] = channelSlot{name: name, secret: sec}
		c.send(okFrame())
		return
	case protocol.CmdGetStats:
		if n < 2 {
			break
		}
		r.statsFrame(c, f[1])
		return
	case protocol.CmdExportPrivateKey:
		c.send(append([]byte{protocol.RespPrivateKey}, r.self.prv[:]...))
		return
	case protocol.CmdImportPrivateKey:
		if n < 65 {
			break
		}
		var k packet.PrivateKey
		copy(k[:], f[1:65])
		id, err := identityFromExpanded(k)
		if err != nil {
			c.send(errFrame(protocol.ErrIllegalArg))
			return
		}
		r.self = id
		r.w.nodes[0].id = id
		r.sessions = map[[32]byte]byte{}
		c.send(okFrame())
		return
	case protocol.CmdReboot:
		if n >= 7 && string(f[1:7]) == "reboot" {
			// The board resets: the link drops without a reply.
			r.sessions = map[[32]byte]byte{}
			c.shut(io.EOF)
			r.conn = nil
			return
		}
	case protocol.CmdFactoryReset:
		if n >= 6 && string(f[1:6]) == "reset" {
			c.send(okFrame())
			return
		}
	case protocol.CmdSignStart:
		r.signing, r.signBuf = true, nil
		c.send(le.AppendUint32([]byte{protocol.RespSignStart, 0}, maxSignBytes))
		return
	case protocol.CmdSignData:
		if n < 2 {
			break
		}
		if !r.signing || len(r.signBuf)+n-1 > maxSignBytes {
			code := protocol.ErrTableFull
			if !r.signing {
				code = protocol.ErrBadState
			}
			c.send(errFrame(code))
			return
		}
		r.signBuf = append(r.signBuf, f[1:]...)
		c.send(okFrame())
		return
	case protocol.CmdSignFinish:
		if !r.signing {
			c.send(errFrame(protocol.ErrBadState))
			return
		}
		sig := r.self.sign(r.signBuf)
		r.signing, r.signBuf = false, nil
		c.send(append([]byte{protocol.RespSignature}, sig...))
		return
	case protocol.CmdRunCLICommand:
		if n < 3 {
			break
		}
		c.send(append([]byte{protocol.RespCLIReply}, r.companionCLI(string(f[1:]))...))
		return
	case protocol.CmdHasConnection:
		if n < 33 {
			break
		}
		var pub [32]byte
		copy(pub[:], f[1:33])
		if _, ok := r.sessions[pub]; ok {
			c.send(okFrame())
		} else {
			c.send(errFrame(protocol.ErrNotFound))
		}
		return
	case protocol.CmdLogout:
		if n < 33 {
			break
		}
		var pub [32]byte
		copy(pub[:], f[1:33])
		delete(r.sessions, pub)
		c.send(okFrame())
		return
	case protocol.CmdSendRawData:
		if n < 6 {
			break
		}
		r.countTx(false)
		c.send(okFrame())
		return
	case protocol.CmdSendRawPacket:
		if n < 4 {
			break
		}
		if _, err := packet.Parse(f[2:]); err != nil {
			c.send(errFrame(protocol.ErrIllegalArg))
			return
		}
		r.countTx(true)
		c.send(okFrame())
		return
	case protocol.CmdSendTxtMsg:
		if n < 14 {
			break
		}
		r.sendTxt(c, f)
		return
	case protocol.CmdSendChannelTxtMsg:
		if n < 7 {
			break
		}
		r.sendChannelTxt(c, f)
		return
	case protocol.CmdSendChannelData:
		if n < 4 {
			c.send(errFrame(protocol.ErrIllegalArg))
			return
		}
		if int(f[1]) >= maxChannels || r.channels[f[1]].empty() {
			c.send(errFrame(protocol.ErrNotFound))
			return
		}
		r.countTx(true)
		c.send(okFrame())
		return
	case protocol.CmdSendLogin:
		if n < 33 {
			break
		}
		r.login(c, f)
		return
	case protocol.CmdSendBinaryReq:
		if n < 34 {
			break
		}
		r.binaryReq(c, f)
		return
	case protocol.CmdSendStatusReq:
		if n < 33 {
			break
		}
		r.legacyReq(c, f[1:33], protocol.ReqGetStatus)
		return
	case protocol.CmdSendTelemetryReq:
		if n == 4 {
			b := []byte{protocol.PushTelemetryResponse, 0}
			b = append(b, r.self.pub[:6]...)
			c.send(append(b, lppVoltTemp(float64(r.battMV())/1000, 24.5)...))
			return
		}
		if n < 36 {
			break
		}
		r.legacyReq(c, f[4:36], protocol.ReqGetTelemetryData)
		return
	case protocol.CmdSendAnonReq:
		if n <= 33 {
			break
		}
		ct := r.findContact(f[1:33])
		flood := ct == nil || ct.outPathLen == protocol.OutPathUnknown
		r.countTx(flood)
		tag := r.rng.Uint32()
		c.send(sentFrame(flood, tag, estTimeout(flood, 2)))
		if r.opts.Scenarios && ct != nil {
			r.anonReply(c, ct, tag, f[33:])
		}
		return
	case protocol.CmdSendPathDiscoveryReq:
		if n < 34 || f[1] != 0 {
			break
		}
		r.pathDiscovery(c, f[2:34])
		return
	case protocol.CmdSendTracePath:
		if n <= 10 || n-10 >= 184-5 {
			break
		}
		r.trace(c, f)
		return
	case protocol.CmdSendControlData:
		if n < 2 || f[1]&0x80 == 0 {
			break
		}
		r.controlData(c, f[1:])
		return
	}
	c.send(errFrame(protocol.ErrUnsupportedCmd))
}

func (r *Radio) countTx(flood bool) {
	r.stats.sent++
	if flood {
		r.stats.sentFlood++
	} else {
		r.stats.sentDirect++
	}
	r.stats.txAirMS += 150 + uint64(r.rng.IntN(250)) //nolint:gosec
}

func (r *Radio) countRx(flood bool, snr float64, rssi int, n int) {
	r.stats.recv++
	if flood {
		r.stats.recvFlood++
	} else {
		r.stats.recvDirect++
	}
	r.stats.lastSNR, r.stats.lastRSSI = snr, int8(rssi) //nolint:gosec
	r.stats.rxAirMS += 40 + uint64(n)*2                 //nolint:gosec
}

func (r *Radio) battMV() uint16 {
	elapsed := time.Since(r.start).Hours()
	v := 4120 - int(elapsed*15) + r.rng.IntN(11) - 5
	return uint16(max(3500, v)) //nolint:gosec
}

func (r *Radio) noiseFloor() int16 {
	return int16(-114 + r.rng.IntN(7)) //nolint:gosec
}

func (r *Radio) statsFrame(c *conn, kind byte) {
	b := []byte{protocol.RespStats, kind}
	switch kind {
	case protocol.StatsCore:
		b = le.AppendUint16(b, r.battMV())
		b = le.AppendUint32(b, uint32(time.Since(r.start).Seconds())+7*3600) //nolint:gosec
		b = le.AppendUint16(b, 0)
		b = append(b, byte(r.rng.IntN(2))) //nolint:gosec
	case protocol.StatsRadio:
		b = le.AppendUint16(b, uint16(r.noiseFloor()))                       //nolint:gosec
		b = append(b, byte(r.stats.lastRSSI), byte(int8(r.stats.lastSNR*4))) //nolint:gosec
		b = le.AppendUint32(b, uint32(r.stats.txAirMS/1000))                 //nolint:gosec
		b = le.AppendUint32(b, uint32(r.stats.rxAirMS/1000))                 //nolint:gosec
	case protocol.StatsPackets:
		s := &r.stats
		for _, v := range []uint32{s.recv, s.sent, s.sentFlood, s.sentDirect, s.recvFlood, s.recvDirect, s.recvErrors} {
			b = le.AppendUint32(b, v)
		}
	default:
		c.send(errFrame(protocol.ErrIllegalArg))
		return
	}
	c.send(b)
}

func (r *Radio) addUpdateContact(c *conn, f []byte) {
	var pub [32]byte
	copy(pub[:], f[1:33])
	ct := r.findContact(pub[:])
	isNew := ct == nil
	if isNew {
		if len(r.contacts) >= maxContacts {
			c.send(errFrame(protocol.ErrTableFull))
			return
		}
		ct = &storedContact{pub: pub}
	}
	pc, err := protocol.ParseContact(padTo(f, 148))
	if err != nil {
		c.send(errFrame(protocol.ErrUnsupportedCmd))
		return
	}
	ct.typ, ct.flags, ct.outPathLen = pc.Type, pc.Flags, pc.OutPathLen
	ct.outPath = append([]byte(nil), pc.OutPath...)
	if len(f) >= 132 {
		ct.name = pc.Name
	}
	if len(f) >= 136 {
		ct.lastAdvert = pc.LastAdvert
	}
	if len(f) >= 144 {
		ct.lat, ct.lon = pc.Lat, pc.Lon
	}
	ct.lastMod = r.deviceNow()
	if len(f) >= 148 && pc.LastMod != 0 {
		ct.lastMod = pc.LastMod
	}
	if isNew {
		r.contacts = append(r.contacts, ct)
	}
	c.send(okFrame())
}

func padTo(b []byte, n int) []byte {
	if len(b) >= n {
		return b
	}
	out := make([]byte, n)
	copy(out, b)
	return out
}

func (r *Radio) importContact(raw []byte) bool {
	p, err := packet.Parse(raw)
	if err != nil || p.Type != packet.TypeAdvert {
		return false
	}
	a, err := packet.DecodeAdvert(p.Payload)
	if err != nil || !a.SigValid {
		return false
	}
	var pub [32]byte
	copy(pub[:], p.Payload[:32])
	ct := r.findContact(pub[:])
	if ct == nil {
		if len(r.contacts) >= maxContacts {
			return false
		}
		ct = &storedContact{pub: pub, outPathLen: protocol.OutPathUnknown}
		r.contacts = append(r.contacts, ct)
	}
	ct.typ, ct.name, ct.lastAdvert, ct.lastMod = byte(a.NodeType), a.Name, a.Timestamp, r.deviceNow() //nolint:gosec
	if a.Lat != nil {
		ct.lat, ct.lon = *a.Lat, *a.Lon
	}
	return true
}

func (r *Radio) advertPath(c *conn, prefix []byte) {
	for _, nd := range r.w.nodes[1:] {
		if !bytes.Equal(nd.id.pub[:len(prefix)], prefix) {
			continue
		}
		ts, ok := r.heard[nd.id.pub]
		if !ok || !nd.reachable {
			break
		}
		path := r.w.pathHashes(reversed(nd.path))
		b := le.AppendUint32([]byte{protocol.RespAdvertPath}, ts)
		b = append(b, byte(len(path))) //nolint:gosec
		c.send(append(b, path...))
		return
	}
	c.send(errFrame(protocol.ErrNotFound))
}

func (r *Radio) companionCLI(cmd string) string {
	cmd = strings.TrimSpace(cmd)
	prefix := ""
	if len(cmd) > 4 && cmd[2] == '|' {
		prefix, cmd = cmd[:3], cmd[3:]
	}
	switch {
	case cmd == "ver":
		return prefix + fwVersion + " (Build: " + fwBuildDate + ")"
	case cmd == "clock":
		return prefix + time.Unix(int64(r.deviceNow()), 0).UTC().Format("15:04 - 2/1/2006 UTC")
	case cmd == "get name":
		return prefix + "> " + r.prefs.name
	case cmd == "get radio":
		return prefix + "> " + radioParams(&r.prefs)
	case strings.HasPrefix(cmd, "set "):
		return prefix + "OK"
	}
	return prefix + "Unknown command"
}

func radioParams(p *prefs) string {
	return strings.Join([]string{ftoa(float64(p.freqKHz)/1000, 3), ftoa(float64(p.bwHz)/1000, 1), itoa(int(p.sf)), itoa(int(p.cr))}, ",")
}

func ftoa(v float64, prec int) string { return strconv.FormatFloat(v, 'f', prec, 64) }
func itoa(v int) string               { return strconv.Itoa(v) }
