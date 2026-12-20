// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package sim

import (
	"bytes"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/vavallee/hoplight/internal/meshcore/packet"
	"github.com/vavallee/hoplight/internal/meshcore/protocol"
)

const permAdmin byte = 3

// target resolves a stored contact to its simulated node and hop count.
func (r *Radio) target(ct *storedContact) (nd *node, flood bool, hops int) {
	flood = ct.outPathLen == protocol.OutPathUnknown
	nd = r.w.byPub(ct.pub)
	hops = 2
	if nd != nil && nd.reachable {
		hops = nd.hops
	} else {
		nd = nil
	}
	return nd, flood, hops
}

// learnPath mirrors the firmware learning a contact's out path from the PATH
// return of a flood exchange, announcing it with PUSH_PATH_UPDATED.
func (r *Radio) learnPath(c *conn, nd *node) {
	ct := r.findContact(nd.id.pub[:])
	if ct == nil || ct.outPathLen != protocol.OutPathUnknown {
		return
	}
	ct.outPathLen = byte(nd.hops) //nolint:gosec
	ct.outPath = r.w.pathHashes(nd.path)
	ct.lastMod = r.deviceNow()
	c.send(append([]byte{protocol.PushPathUpdated}, nd.id.pub[:]...))
}

// replyPathLen is the path_len reported for a message from nd: hop count when
// it arrived by flood, 0xFF when direct.
func (r *Radio) replyPathLen(nd *node) byte {
	if ct := r.findContact(nd.id.pub[:]); ct != nil && ct.outPathLen != protocol.OutPathUnknown {
		return protocol.OutPathUnknown
	}
	return byte(nd.hops) //nolint:gosec
}

func snrByte(snr float64) byte {
	v := math.Round(snr * 4)
	v = math.Max(-128, math.Min(127, v))
	return byte(int8(v))
}

func (r *Radio) jitterSNR(snr float64) float64 {
	return math.Round((snr+(r.rng.Float64()-0.5)*1.5)*4) / 4
}

// queueContactMsg queues a received direct message for SYNC_NEXT_MESSAGE.
func (r *Radio) queueContactMsg(nd *node, txtType byte, ts uint32, text string, pathLen byte) {
	var b []byte
	if r.appVer >= 3 {
		b = []byte{protocol.RespContactMsgRecvV3, snrByte(r.jitterSNR(r.w.rxSNR(nd))), 0, 0}
	} else {
		b = []byte{protocol.RespContactMsgRecv}
	}
	b = append(b, nd.id.pub[:6]...)
	b = append(b, pathLen, txtType)
	b = le.AppendUint32(b, ts)
	r.queueMessage(append(b, text...))
}

func (r *Radio) queueChannelMsg(idx int, snr float64, pathLen byte, ts uint32, text string) {
	var b []byte
	if r.appVer >= 3 {
		b = []byte{protocol.RespChannelMsgRecvV3, snrByte(snr), 0, 0}
	} else {
		b = []byte{protocol.RespChannelMsgRecv}
	}
	b = append(b, byte(idx), pathLen, protocol.TxtPlain) //nolint:gosec
	b = le.AppendUint32(b, ts)
	r.queueMessage(append(b, text...))
}

func (r *Radio) sendTxt(c *conn, f []byte) {
	txtType, attempt := f[1], f[2]
	ts := le.Uint32(f[3:7])
	text := cstring(f[13:])
	ct := r.findContact(f[7:13])
	if ct == nil {
		c.send(errFrame(protocol.ErrNotFound))
		return
	}
	if txtType != protocol.TxtPlain && txtType != protocol.TxtCLIData && txtType != protocol.TxtCLICommand {
		c.send(errFrame(protocol.ErrUnsupportedCmd))
		return
	}
	nd, flood, hops := r.target(ct)
	r.countTx(flood)
	if txtType != protocol.TxtPlain {
		_ = r.uniqueTime() // firmware stamps CLI data with its own clock
		c.send(sentFrame(flood, 0, estTimeout(flood, hops)))
		if nd == nil || nd.typ == protocol.AdvTypeChat || r.sessions[nd.id.pub] != permAdmin || r.lost(hops) {
			return // no admin session: the node silently ignores CLI text
		}
		reply := r.nodeCLI(nd, text)
		r.after(c, r.rtt(hops), func() {
			if flood {
				r.learnPath(c, nd)
			}
			r.queueContactMsg(nd, protocol.TxtCLIData, uint32(time.Now().Unix()), reply, r.replyPathLen(nd)) //nolint:gosec
		})
		return
	}
	ack := packet.AckCRC(ts, attempt&3, []byte(text), r.self.pub)
	c.send(sentFrame(flood, ack, estTimeout(flood, hops)))
	if nd == nil || (nd.typ != protocol.AdvTypeChat && nd.typ != protocol.AdvTypeRoom) || r.lost(hops) {
		return
	}
	d := r.rtt(hops)
	r.after(c, d, func() {
		if flood {
			r.learnPath(c, nd)
			r.logRx(c, r.datagramPacket(packet.RouteFlood, packet.TypePath, nd, r.self.pub[0], 32), r.w.rxSNR(nd), true)
		} else {
			raw := []byte{packet.RouteDirect | packet.TypeAck<<2, 0}
			r.logRx(c, le.AppendUint32(raw, ack), r.w.rxSNR(nd), false)
		}
		b := le.AppendUint32([]byte{protocol.PushSendConfirmed}, ack)
		c.send(le.AppendUint32(b, uint32(d.Milliseconds()))) //nolint:gosec
	})
	if r.opts.Traffic && nd.typ == protocol.AdvTypeChat && r.rng.Float64() < 0.35 {
		reply := replyTexts[r.rng.IntN(len(replyTexts))]
		r.after(c, d+20*r.opts.HopDelay+time.Duration(r.rng.Int64N(int64(30*r.opts.HopDelay))), func() {
			r.incomingDM(c, nd, reply)
		})
	}
}

func (r *Radio) sendChannelTxt(c *conn, f []byte) {
	txtType, idx, ts := f[1], int(f[2]), le.Uint32(f[3:7])
	if txtType != protocol.TxtPlain {
		c.send(errFrame(protocol.ErrUnsupportedCmd))
		return
	}
	if idx >= maxChannels || r.channels[idx].empty() {
		c.send(errFrame(protocol.ErrNotFound))
		return
	}
	r.countTx(true)
	c.send(okFrame())
	// A nearby repeater rebroadcasts the flood and the companion hears its
	// own message come back.
	for _, nb := range r.w.nodes[0].links {
		rep := r.w.nodes[nb]
		if rep.typ != protocol.AdvTypeRepeater {
			continue
		}
		text := r.prefs.name + ": " + string(f[7:])
		raw := r.grpTxtPacket(r.channels[idx].secret, ts, text, []byte{rep.id.pub[0]})
		snr, _ := r.w.linkSNR(nb, 0)
		r.after(c, r.rtt(0), func() { r.logRx(c, raw, snr, true) })
		break
	}
}

func (r *Radio) login(c *conn, f []byte) {
	var pub [32]byte
	copy(pub[:], f[1:33])
	pw := cstring(f[33:])
	if len(pw) > 15 {
		pw = pw[:15]
	}
	ct := r.findContact(pub[:])
	if ct == nil {
		c.send(errFrame(protocol.ErrNotFound))
		return
	}
	nd, flood, hops := r.target(ct)
	r.countTx(flood)
	c.send(sentFrame(flood, le.Uint32(pub[0:4]), estTimeout(flood, hops)))
	if nd == nil || nd.typ == protocol.AdvTypeChat || r.lost(hops) {
		return
	}
	var perm byte
	switch pw {
	case r.opts.AdminPassword:
		perm = permAdmin
	case r.opts.GuestPassword:
		perm = 1 // read-only
	default:
		return // wrong password: real firmware stays silent
	}
	r.after(c, r.rtt(hops), func() {
		r.sessions[pub] = perm
		if flood {
			r.learnPath(c, nd)
		}
		b := []byte{protocol.PushLoginSuccess, boolByte(perm == permAdmin)}
		b = append(b, pub[:6]...)
		b = le.AppendUint32(b, uint32(time.Now().Unix())) //nolint:gosec
		c.send(append(b, perm, 2))
	})
}

func (r *Radio) binaryReq(c *conn, f []byte) {
	ct := r.findContact(f[1:33])
	if ct == nil {
		c.send(errFrame(protocol.ErrNotFound))
		return
	}
	data := append([]byte(nil), f[33:]...)
	nd, flood, hops := r.target(ct)
	tag := r.uniqueTime() // firmware request tags are its unique timestamps
	r.countTx(flood)
	c.send(sentFrame(flood, tag, estTimeout(flood, hops)))
	body, ok := r.nodeResponse(nd, data)
	if !ok || r.lost(hops) {
		return
	}
	r.after(c, r.rtt(hops), func() {
		if flood {
			r.learnPath(c, nd)
		}
		b := le.AppendUint32([]byte{protocol.PushBinaryResponse, 0}, tag)
		c.send(append(b, body...))
	})
}

// anonRateLimit and anonRateWindow are the repeater firmware's limit on
// anonymous requests it answers: 4 every 180 seconds (anon_limiter).
const (
	anonRateLimit  = 4
	anonRateWindow = 180 * time.Second
)

// anonReq serves CMD_SEND_ANON_REQ for the owner, regions and basic requests,
// following examples/simple_repeater/MyMesh.cpp onAnonDataRecv: only repeaters
// answer, only a request that arrived direct (a known out path), at most
// anonRateLimit per window, and the reply travels the path the request
// supplies, so a wrong one is never delivered. The rate limit is checked before
// the path, as in the firmware, so such a request still uses up an answer.
func (r *Radio) anonReq(c *conn, pubb, data []byte) {
	ct := r.findContact(pubb)
	if ct == nil {
		// The firmware adds a zero-hop contact for an unknown key; not modelled.
		r.countTx(true)
		c.send(sentFrame(true, r.uniqueTime(), estTimeout(true, 2)))
		return
	}
	nd, flood, hops := r.target(ct)
	tag := r.uniqueTime()
	r.countTx(flood)
	c.send(sentFrame(flood, tag, estTimeout(flood, hops)))
	if flood || nd == nil || nd.typ != protocol.AdvTypeRepeater || len(data) == 0 || r.lost(hops) {
		return
	}
	kind := data[0]
	if kind != protocol.AnonReqRegions && kind != protocol.AnonReqOwner && kind != protocol.AnonReqBasic {
		return
	}
	now := time.Now()
	seen := r.anonAt[nd.id.pub][:0:0]
	for _, t := range r.anonAt[nd.id.pub] {
		if now.Sub(t) < anonRateWindow {
			seen = append(seen, t)
		}
	}
	if len(seen) >= anonRateLimit {
		r.anonAt[nd.id.pub] = seen
		return
	}
	r.anonAt[nd.id.pub] = append(seen, now)
	way, err := protocol.AnonReqBody(kind, ct.outPathLen, ct.outPath)
	if err != nil || !bytes.Equal(way, data) {
		return
	}
	payload := []byte{0}
	switch kind {
	case protocol.AnonReqRegions:
		payload = []byte("*,sim-east,sim-west")
	case protocol.AnonReqOwner:
		payload = []byte(nd.name + "\n" + nd.owner)
	}
	resp := le.AppendUint32(le.AppendUint32([]byte{protocol.PushBinaryResponse, 0}, tag), uint32(now.Unix())) //nolint:gosec
	resp = append(resp, payload...)
	r.after(c, r.rtt(hops), func() { c.send(resp) })
}

// legacyReq serves CMD_SEND_STATUS_REQ / remote CMD_SEND_TELEMETRY_REQ.
func (r *Radio) legacyReq(c *conn, pubb []byte, reqType byte) {
	ct := r.findContact(pubb)
	if ct == nil {
		c.send(errFrame(protocol.ErrNotFound))
		return
	}
	nd, flood, hops := r.target(ct)
	tag := r.uniqueTime()
	r.countTx(flood)
	c.send(sentFrame(flood, tag, estTimeout(flood, hops)))
	body, ok := r.nodeResponse(nd, []byte{reqType, 0, 0, 0, 0})
	if !ok || r.lost(hops) {
		return
	}
	code := protocol.PushStatusResponse
	if reqType == protocol.ReqGetTelemetryData {
		code = protocol.PushTelemetryResponse
	}
	r.after(c, r.rtt(hops), func() {
		b := append([]byte{code, 0}, nd.id.pub[:6]...)
		c.send(append(b, body...))
	})
}

func (r *Radio) pathDiscovery(c *conn, pubb []byte) {
	ct := r.findContact(pubb)
	if ct == nil {
		c.send(errFrame(protocol.ErrNotFound))
		return
	}
	nd, _, hops := r.target(ct)
	r.countTx(true)
	c.send(sentFrame(true, r.uniqueTime(), estTimeout(true, hops)))
	if nd == nil || r.lost(hops) {
		return
	}
	out := r.w.pathHashes(nd.path)
	in := r.w.pathHashes(reversed(nd.path))
	r.after(c, r.rtt(hops), func() {
		// Firmware does not store the discovered path on the contact.
		b := append([]byte{protocol.PushPathDiscoveryResponse, 0}, nd.id.pub[:6]...)
		b = append(b, byte(len(out))) //nolint:gosec
		b = append(b, out...)
		b = append(b, byte(len(in))) //nolint:gosec
		c.send(append(b, in...))
	})
}

func (r *Radio) trace(c *conn, f []byte) {
	pathLen := len(f) - 10
	flags := f[9]
	sz := flags & 3
	if pathLen>>sz > 64 || pathLen%(1<<sz) != 0 {
		c.send(errFrame(protocol.ErrIllegalArg))
		return
	}
	tag, auth := le.Uint32(f[1:5]), le.Uint32(f[5:9])
	hashes := append([]byte(nil), f[10:]...)
	hops := pathLen >> sz
	r.countTx(false)
	c.send(sentFrame(false, tag, estTimeout(false, hops)))

	hsz := 1 << sz
	cur := 0
	var snrs []byte
	for i := 0; i < pathLen; i += hsz {
		next := -1
		for _, nb := range r.w.nodes[cur].links {
			nd := r.w.nodes[nb]
			if nd.typ == protocol.AdvTypeRepeater && bytes.HasPrefix(nd.id.pub[:], hashes[i:i+hsz]) {
				next = nb
				break
			}
		}
		if next < 0 {
			return // no such neighbour: the trace dies silently
		}
		s, _ := r.w.linkSNR(cur, next)
		snrs = append(snrs, snrByte(r.jitterSNR(s)))
		cur = next
	}
	final, ok := r.w.linkSNR(cur, 0)
	if !ok || r.lost(hops) {
		return
	}
	final = r.jitterSNR(final)
	r.after(c, r.hopDelay(hops), func() {
		raw := append([]byte{packet.RouteDirect | packet.TypeTrace<<2, byte(len(snrs))}, snrs...) //nolint:gosec
		raw = le.AppendUint32(raw, tag)
		raw = le.AppendUint32(raw, auth)
		raw = append(raw, flags)
		r.logRx(c, append(raw, hashes...), final, false)

		b := []byte{protocol.PushTraceData, 0, byte(pathLen), flags} //nolint:gosec
		b = le.AppendUint32(b, tag)
		b = le.AppendUint32(b, auth)
		b = append(b, hashes...)
		b = append(b, snrs...)
		c.send(append(b, snrByte(final)))
	})
}

func (r *Radio) controlData(c *conn, payload []byte) {
	r.countTx(false)
	c.send(okFrame())
	if payload[0]&0xF0 != 0x80 || len(payload) < 6 {
		return
	}
	filter := payload[1]
	tag := le.Uint32(payload[2:6])
	keyLen := 32
	if payload[0]&1 != 0 {
		keyLen = 8
	}
	for _, nb := range r.w.nodes[0].links {
		nd := r.w.nodes[nb]
		if nd.typ != protocol.AdvTypeRepeater && nd.typ != protocol.AdvTypeSensor {
			continue
		}
		if filter&(1<<nd.typ) == 0 {
			continue
		}
		them, _ := r.w.linkSNR(0, nb)
		us, _ := r.w.linkSNR(nb, 0)
		us = r.jitterSNR(us)
		resp := []byte{0x90 | nd.typ, snrByte(r.jitterSNR(them))}
		resp = le.AppendUint32(resp, tag)
		resp = append(resp, nd.id.pub[:keyLen]...)
		d := r.hopDelay(0) + time.Duration(r.rng.Int64N(int64(4*r.opts.HopDelay)))
		r.after(c, d, func() {
			r.logRx(c, append([]byte{packet.RouteDirect | packet.TypeControl<<2, 0}, resp...), us, false)
			f := []byte{protocol.PushControlData, snrByte(us), byte(rssiFor(us)), 0} //nolint:gosec
			c.send(append(f, resp...))
		})
	}
}

// nodeResponse builds a remote node's answer to a binary request body.
func (r *Radio) nodeResponse(nd *node, data []byte) ([]byte, bool) {
	if nd == nil || len(data) == 0 {
		return nil, false
	}
	perm, logged := r.sessions[nd.id.pub]
	needLogin := r.opts.RequireLogin && !logged
	server := nd.typ == protocol.AdvTypeRepeater || nd.typ == protocol.AdvTypeRoom
	switch data[0] {
	case protocol.ReqGetStatus:
		if !server || needLogin {
			return nil, false
		}
		return r.nodeStatus(nd), true
	case protocol.ReqGetTelemetryData:
		if needLogin && nd.typ != protocol.AdvTypeChat {
			return nil, false
		}
		return r.nodeTelemetry(nd), true
	case protocol.ReqGetAccessList:
		if !server || perm != permAdmin || (len(data) >= 3 && (data[1] != 0 || data[2] != 0)) {
			return nil, false
		}
		return r.nodeACL(nd), true
	case protocol.ReqGetNeighbours:
		if nd.typ != protocol.AdvTypeRepeater || needLogin || len(data) < 7 || data[1] != 0 {
			return nil, false
		}
		return r.nodeNeighbours(nd, data), true
	case protocol.ReqGetOwnerInfo:
		if nd.typ == protocol.AdvTypeChat || needLogin {
			return nil, false
		}
		return []byte(fmt.Sprintf("%s\n%s\n%s", "v1.19.0", nd.name, nd.owner)), true
	}
	return nil, false
}

func (r *Radio) nodeUptime(nd *node) uint32 {
	return nd.uptime0 + uint32(time.Since(r.start).Seconds()) //nolint:gosec
}

func (r *Radio) nodeStatus(nd *node) []byte {
	up := r.nodeUptime(nd)
	recv, sent := up/7+uint32(nd.idx)*13, up/11+uint32(nd.idx)*7 //nolint:gosec
	recvFlood, sentFlood := recv*85/100, sent*80/100
	snr, _ := r.w.linkSNR(0, nd.idx)
	if len(nd.path) > 0 {
		snr, _ = r.w.linkSNR(nd.path[len(nd.path)-1], nd.idx)
	}
	b := le.AppendUint16(nil, uint16(nd.battMV+r.rng.IntN(9)-4)) //nolint:gosec
	b = le.AppendUint16(b, uint16(r.rng.IntN(3)))                //nolint:gosec
	b = le.AppendUint16(b, uint16(r.noiseFloor()))               //nolint:gosec
	b = le.AppendUint16(b, uint16(int16(rssiFor(snr))))          //nolint:gosec
	b = le.AppendUint32(b, recv)
	b = le.AppendUint32(b, sent)
	b = le.AppendUint32(b, sent/5) // tx airtime secs
	b = le.AppendUint32(b, up)
	b = le.AppendUint32(b, sentFlood)
	b = le.AppendUint32(b, sent-sentFlood)
	b = le.AppendUint32(b, recvFlood)
	b = le.AppendUint32(b, recv-recvFlood)
	b = le.AppendUint16(b, 0)                                // err events
	b = le.AppendUint16(b, uint16(int16(math.Round(snr*4)))) //nolint:gosec
	b = le.AppendUint16(b, uint16(min(recv/90, 0xFFFF)))     //nolint:gosec
	b = le.AppendUint16(b, uint16(min(recv/12, 0xFFFF)))     //nolint:gosec
	if nd.typ == protocol.AdvTypeRoom {
		b = le.AppendUint16(b, uint16(40+nd.idx*3))  //nolint:gosec
		return le.AppendUint16(b, uint16(25+nd.idx)) //nolint:gosec
	}
	b = le.AppendUint32(b, recv/4) // rx airtime secs
	return le.AppendUint32(b, recv/200)
}

func be16(b []byte, v int) []byte { return append(b, byte(v>>8), byte(v)) }
func be24(b []byte, v int) []byte { return append(b, byte(v>>16), byte(v>>8), byte(v)) }

func lppVoltTemp(volts, tempC float64) []byte {
	b := be16([]byte{1, 116}, int(math.Round(volts*100)))
	return be16(append(b, 1, 103), int(math.Round(tempC*10)))
}

func (r *Radio) nodeTelemetry(nd *node) []byte {
	t := nd.tempC + 2*math.Sin(time.Since(r.start).Hours()) + r.rng.Float64()*0.4 - 0.2
	b := lppVoltTemp(float64(nd.battMV+r.rng.IntN(9)-4)/1000, t)
	if nd.shareLoc && nd.typ != protocol.AdvTypeRepeater {
		b = append(b, 1, 136)
		b = be24(b, int(math.Round(nd.lat*10000)))
		b = be24(b, int(math.Round(nd.lon*10000)))
		b = be24(b, 4200+nd.idx*100)
	}
	if nd.typ == protocol.AdvTypeSensor {
		b = append(b, 2, 104, byte(math.Round((45+r.rng.Float64()*30)*2)))
		b = be16(append(b, 2, 115), int(math.Round((1008+r.rng.Float64()*14)*10)))
		b = be16(append(b, 2, 101), 200+r.rng.IntN(8000))
	}
	return b
}

func (r *Radio) nodeACL(nd *node) []byte {
	b := append([]byte(nil), r.self.pub[:6]...)
	b = append(b, permAdmin)
	for k := 1; k <= 3; k++ {
		o := r.w.nodes[1+(nd.idx*7+k*5)%(len(r.w.nodes)-1)]
		if o == nd {
			continue
		}
		b = append(b, o.id.pub[:6]...)
		b = append(b, byte(k%3)) //nolint:gosec
	}
	return b
}

type neighbour struct {
	pub [32]byte
	ago uint32
	snr float64
}

func (r *Radio) neighbourList(nd *node) []neighbour {
	elapsed := uint32(time.Since(r.start).Seconds()) //nolint:gosec
	var out []neighbour
	for _, l := range nd.links {
		o := r.w.nodes[l]
		if o.typ != protocol.AdvTypeRepeater {
			continue
		}
		s, _ := r.w.linkSNR(l, nd.idx)
		ago := uint32(30+(nd.idx*131+l*977)%7200) + elapsed%900 //nolint:gosec
		out = append(out, neighbour{pub: o.id.pub, ago: ago, snr: s})
	}
	return out
}

func (r *Radio) nodeNeighbours(nd *node, data []byte) []byte {
	count := int(data[2])
	offset := int(le.Uint16(data[3:5]))
	order := data[5]
	plen := min(int(data[6]), 32)
	list := r.neighbourList(nd)
	switch order {
	case 0:
		sort.SliceStable(list, func(i, j int) bool { return list[i].ago < list[j].ago })
	case 1:
		sort.SliceStable(list, func(i, j int) bool { return list[i].ago > list[j].ago })
	case 2:
		sort.SliceStable(list, func(i, j int) bool { return list[i].snr > list[j].snr })
	case 3:
		sort.SliceStable(list, func(i, j int) bool { return list[i].snr < list[j].snr })
	}
	var res []byte
	n := 0
	for i := 0; i < count && i+offset < len(list); i++ {
		if len(res)+plen+5 > 130 {
			break
		}
		e := list[i+offset]
		res = append(res, e.pub[:plen]...)
		res = le.AppendUint32(res, e.ago)
		res = append(res, snrByte(e.snr))
		n++
	}
	b := le.AppendUint16(nil, uint16(len(list))) //nolint:gosec
	b = le.AppendUint16(b, uint16(n))            //nolint:gosec
	return append(b, res...)
}

// nodeCLI answers a remote CLI command, reflecting an optional "xx|" prefix.
func (r *Radio) nodeCLI(nd *node, cmd string) string {
	cmd = strings.TrimLeft(cmd, " ")
	prefix := ""
	if len(cmd) > 4 && cmd[2] == '|' {
		prefix, cmd = cmd[:3], cmd[3:]
	}
	cmd = strings.TrimSpace(cmd)
	var out string
	switch {
	case cmd == "ver":
		out = "v1.19.0 (Build: " + fwBuildDate + ")"
	case cmd == "clock":
		out = time.Now().UTC().Format("15:04 - 2/1/2006 UTC")
	case cmd == "get name":
		out = "> " + nd.name
	case cmd == "get owner.info":
		out = "> " + nd.owner
	case cmd == "get radio":
		out = "> " + radioParams(&r.prefs)
	case cmd == "get tx":
		out = "> 22"
	case cmd == "get radio.rxgain":
		out = "> on"
	case cmd == "get repeat":
		out = "> " + map[bool]string{true: "on", false: "off"}[nd.typ == protocol.AdvTypeRepeater]
	case cmd == "neighbors" || cmd == "neighbours":
		var lines []string
		for _, e := range r.neighbourList(nd) {
			lines = append(lines, fmt.Sprintf("%X:%d:%d", e.pub[:4], e.ago, int(math.Round(e.snr*4))))
		}
		if len(lines) == 0 {
			out = "-none-"
		} else {
			out = strings.Join(lines, "\n")
		}
	case cmd == "advert":
		out = "OK - Advert sent"
	case cmd == "reboot":
		out = "OK - rebooting"
	case strings.HasPrefix(cmd, "set "), strings.HasPrefix(cmd, "password "):
		out = "OK"
	default:
		out = "Unknown command"
	}
	s := prefix + out
	if len(s) > protocol.MaxTextLen {
		s = s[:protocol.MaxTextLen]
	}
	return s
}
