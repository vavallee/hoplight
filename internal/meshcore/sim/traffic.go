// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package sim

import (
	"math"
	"time"

	"github.com/vavallee/hoplight/internal/meshcore/packet"
	"github.com/vavallee/hoplight/internal/meshcore/protocol"
)

var (
	channelTexts = []string{"anyone on tonight?", "test from the north side", "good copy, 2 hops here", "new repeater going up on the hill this weekend",
		"SNR looks great today", "is the bridge repeater down?", "heading out on the trail, will check coverage", "morning mesh 👋",
		"battery at 40%, solar doing its job", "who runs the coffee room server?", "73", "copy that", "rain incoming, stay dry",
		"just flashed 1.19, all good", "ping", "hearing you loud and clear", "anyone near the harbour?", "trace to the summit looks clean"}
	dmTexts    = []string{"hey, you around?", "got your message 👍", "testing DM range from downtown", "can you see the new repeater?", "thanks!", "ok sounds good", "meet at the park at 6?"}
	replyTexts = []string{"👍 got it", "copy!", "loud and clear", "ack, thanks", "yep, here", "received, 73"}
)

// rssiFor approximates RSSI from SNR over a -116 dBm noise floor.
func rssiFor(snr float64) int {
	v := -116 + math.Max(snr, -8)
	return int(math.Max(-127, math.Min(-40, math.Round(v))))
}

// logRx pushes PUSH_LOG_RX_DATA for a raw packet heard at snr.
func (r *Radio) logRx(c *conn, raw []byte, snr float64, flood bool) {
	if len(raw)+3 > protocol.MaxFrame {
		return
	}
	snr = r.jitterSNR(snr)
	rssi := rssiFor(snr) + r.rng.IntN(5) - 2
	r.countRx(flood, snr, rssi, len(raw))
	f := []byte{protocol.PushLogRxData, snrByte(snr), byte(int8(rssi))} //nolint:gosec
	c.send(append(f, raw...))
}

func header(route, typ int) byte { return byte(typ<<2 | route) } //nolint:gosec

func withPath(h byte, path []byte, payload []byte) []byte {
	b := append([]byte{h, byte(len(path))}, path...) //nolint:gosec
	return append(b, payload...)
}

// advertPacket builds a signed flood ADVERT.
func (r *Radio) advertPacket(id identity, typ byte, name string, lat, lon float64, loc bool, ts uint32, path []byte) []byte {
	app := []byte{typ | 0x80}
	if loc {
		app[0] |= 0x10
		app = appendI32(app, lat)
		app = appendI32(app, lon)
	}
	if len(name) > 31 {
		name = name[:31]
	}
	app = append(app, name...)
	msg := append(append([]byte(nil), id.pub[:]...), le.AppendUint32(nil, ts)...)
	msg = append(msg, app...)
	sig := id.sign(msg)
	payload := append(append([]byte(nil), id.pub[:]...), le.AppendUint32(nil, ts)...)
	payload = append(payload, sig...)
	payload = append(payload, app...)
	return withPath(header(packet.RouteFlood, packet.TypeAdvert), path, payload)
}

// grpTxtPacket builds a flood GRP_TXT for "Sender: text" on a channel key.
func (r *Radio) grpTxtPacket(secret [16]byte, ts uint32, text string, path []byte) []byte {
	pt := le.AppendUint32(nil, ts)
	pt = append(pt, protocol.TxtPlain<<2)
	pt = append(pt, text...)
	if len(pt) > 160 {
		pt = pt[:160]
	}
	mac, ct := packet.EncryptThenMAC(secret[:], pt)
	payload := append([]byte{packet.ChannelHash(secret[:])}, mac...)
	return withPath(header(packet.RouteFlood, packet.TypeGrpTxt), path, append(payload, ct...))
}

// dmPacket builds a TXT_MSG from a node to the companion, encrypted with the
// real ECDH shared secret.
func (r *Radio) dmPacket(from *node, ts uint32, text string, flood bool) []byte {
	secret, err := packet.SharedSecret(from.id.prv, r.self.pub)
	if err != nil {
		return nil
	}
	pt := le.AppendUint32(nil, ts)
	pt = append(pt, protocol.TxtPlain<<2)
	pt = append(pt, text...)
	mac, ct := packet.EncryptThenMAC(secret[:], pt)
	payload := append([]byte{r.self.pub[0], from.id.pub[0]}, mac...)
	payload = append(payload, ct...)
	if flood {
		return withPath(header(packet.RouteFlood, packet.TypeTxtMsg), r.w.pathHashes(reversed(from.path)), payload)
	}
	return withPath(header(packet.RouteDirect, packet.TypeTxtMsg), nil, payload)
}

// datagramPacket builds a peer datagram (REQ/RESPONSE/TXT/PATH) with an
// opaque ciphertext of ctLen bytes, as heard from a node's direction.
func (r *Radio) datagramPacket(route, typ int, from *node, dest byte, ctLen int) []byte {
	payload := []byte{dest, from.id.pub[0], byte(r.rng.IntN(256)), byte(r.rng.IntN(256))} //nolint:gosec
	for range ctLen {
		payload = append(payload, byte(r.rng.IntN(256))) //nolint:gosec
	}
	var path []byte
	if route == packet.RouteFlood {
		path = r.w.pathHashes(reversed(from.path))
	}
	return withPath(header(route, typ), path, payload)
}

func (r *Radio) trafficLoop(c *conn) {
	for {
		iv := r.opts.TrafficInterval
		d := iv/2 + time.Duration(r.randInt64(int64(iv)))
		t := time.NewTimer(d)
		select {
		case <-c.closedCh:
			t.Stop()
			return
		case <-t.C:
		}
		r.mu.Lock()
		if r.conn == c && !c.isClosed() {
			r.trafficEvent(c)
		}
		r.mu.Unlock()
	}
}

func (r *Radio) randInt64(n int64) int64 {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.rng.Int64N(n + 1)
}

func (r *Radio) randomNode(filter func(*node) bool) *node {
	var cand []*node
	for _, nd := range r.w.nodes[1:] {
		if nd.reachable && !nd.silent && (filter == nil || filter(nd)) {
			cand = append(cand, nd)
		}
	}
	if len(cand) == 0 {
		return nil
	}
	return cand[r.rng.IntN(len(cand))]
}

func (r *Radio) trafficEvent(c *conn) {
	switch roll := r.rng.Float64(); {
	case roll < 0.28:
		r.trafficAdvert(c)
	case roll < 0.58:
		r.trafficChannel(c)
	case roll < 0.65:
		nd := r.randomNode(func(n *node) bool {
			return n.typ == protocol.AdvTypeChat && r.findContact(n.id.pub[:]) != nil
		})
		if nd != nil {
			r.incomingDM(c, nd, dmTexts[r.rng.IntN(len(dmTexts))])
		}
	default:
		r.trafficNoise(c)
	}
}

func (r *Radio) trafficAdvert(c *conn) {
	nd := r.randomNode(nil)
	if nd == nil {
		return
	}
	r.advertFrom(c, nd)
}

// advertFrom has nd advertise now: the companion hears the advert flooded
// along nd's path.
func (r *Radio) advertFrom(c *conn, nd *node) {
	now := uint32(r.now().Unix()) //nolint:gosec
	nd.advertAt = now
	// The advert is stamped with the node's own clock, which may be wrong.
	stamp := uint32(int64(now) + nd.skew) //nolint:gosec
	raw := r.advertPacket(nd.id, nd.typ, nd.name, nd.lat, nd.lon, nd.shareLoc, stamp, r.w.pathHashes(reversed(nd.path)))
	r.logRx(c, raw, r.w.rxSNR(nd), true)
	r.heard[nd.id.pub] = r.deviceNow()
	if ct := r.findContact(nd.id.pub[:]); ct != nil {
		ct.lastAdvert, ct.lastMod = stamp, r.deviceNow()
		c.send(append([]byte{protocol.PushAdvert}, nd.id.pub[:]...))
		return
	}
	ct := r.contactFromNode(nd)
	ct.lastMod = r.deviceNow()
	if r.prefs.manualAdd&1 == 0 && len(r.contacts) < maxContacts {
		r.contacts = append(r.contacts, ct)
	}
	c.send(contactFrame(protocol.PushNewAdvert, ct))
}

func (r *Radio) trafficChannel(c *conn) {
	nd := r.randomNode(func(n *node) bool { return n.typ == protocol.AdvTypeChat || n.typ == protocol.AdvTypeRoom })
	if nd == nil {
		return
	}
	secret := protocol.PublicChannelSecret
	if r.rng.Float64() < 0.3 {
		secret = packet.HashtagChannelKey("#test")
	}
	ts := uint32(time.Now().Unix()) //nolint:gosec
	text := nd.name + ": " + channelTexts[r.rng.IntN(len(channelTexts))]
	snr := r.w.rxSNR(nd)
	r.logRx(c, r.grpTxtPacket(secret, ts, text, r.w.pathHashes(reversed(nd.path))), snr, true)
	for i, ch := range r.channels {
		if !ch.empty() && ch.secret == secret {
			r.queueChannelMsg(i, r.jitterSNR(snr), byte(nd.hops), ts, text) //nolint:gosec
			break
		}
	}
}

// incomingDM simulates a direct message from nd arriving at the companion.
func (r *Radio) incomingDM(c *conn, nd *node, text string) {
	ts := uint32(time.Now().Unix()) //nolint:gosec
	pl := r.replyPathLen(nd)
	if raw := r.dmPacket(nd, ts, text, pl != protocol.OutPathUnknown); raw != nil {
		r.logRx(c, raw, r.w.rxSNR(nd), pl != protocol.OutPathUnknown)
	}
	if r.findContact(nd.id.pub[:]) == nil {
		return // firmware can only decrypt DMs from stored contacts
	}
	r.queueContactMsg(nd, protocol.TxtPlain, ts, text, pl)
}

// trafficNoise emits packets HopLight can frame but not decrypt.
func (r *Radio) trafficNoise(c *conn) {
	src := r.randomNode(nil)
	if src == nil {
		return
	}
	other := r.randomNode(func(n *node) bool { return n != src })
	if other == nil {
		other = src
	}
	snr := r.w.rxSNR(src)
	switch r.rng.IntN(7) {
	case 0: // ACK, usually sent direct
		raw := []byte{header(packet.RouteDirect, packet.TypeAck), 0}
		r.logRx(c, le.AppendUint32(raw, r.rng.Uint32()), snr, false)
	case 1:
		r.logRx(c, r.datagramPacket(packet.RouteFlood, packet.TypeTxtMsg, src, other.id.pub[0], 16*(1+r.rng.IntN(3))), snr, true)
	case 2:
		r.logRx(c, r.datagramPacket(packet.RouteFlood, packet.TypePath, src, other.id.pub[0], 16*(1+r.rng.IntN(2))), snr, true)
	case 3:
		typ := packet.TypeReq
		if r.rng.IntN(2) == 0 {
			typ = packet.TypeResponse
		}
		r.logRx(c, r.datagramPacket(packet.RouteFlood, typ, src, other.id.pub[0], 16*(1+r.rng.IntN(4))), snr, true)
	case 4: // someone else's trace passing through a repeater we hear
		var hops []byte
		for _, nb := range r.w.nodes[0].links {
			if r.w.nodes[nb].typ == protocol.AdvTypeRepeater {
				hops = append(hops, r.w.nodes[nb].id.pub[0])
			}
		}
		if len(hops) == 0 {
			return
		}
		hops = hops[:1+r.rng.IntN(len(hops))]
		n := r.rng.IntN(len(hops) + 1)
		raw := []byte{header(packet.RouteDirect, packet.TypeTrace), byte(n)} //nolint:gosec
		for range n {
			raw = append(raw, snrByte(float64(r.rng.IntN(40)-12)/4))
		}
		raw = le.AppendUint32(raw, r.rng.Uint32())
		raw = le.AppendUint32(raw, 0)
		raw = append(raw, 0)
		r.logRx(c, append(raw, hops...), snr, false)
	case 5: // channel we have no key for
		var key [16]byte
		for i := range key {
			key[i] = byte(r.rng.IntN(256)) //nolint:gosec
		}
		r.logRx(c, r.grpTxtPacket(key, uint32(time.Now().Unix()), "someone: private chatter", r.w.pathHashes(reversed(src.path))), snr, true) //nolint:gosec
	case 6:
		payload := append([]byte{other.id.pub[0]}, src.id.pub[:]...)
		payload = append(payload, byte(r.rng.IntN(256)), byte(r.rng.IntN(256))) //nolint:gosec
		for range 16 {
			payload = append(payload, byte(r.rng.IntN(256))) //nolint:gosec
		}
		r.logRx(c, withPath(header(packet.RouteFlood, packet.TypeAnonReq), r.w.pathHashes(reversed(src.path)), payload), snr, true)
	}
}
