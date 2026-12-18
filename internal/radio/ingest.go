// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package radio

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"runtime/debug"
	"strings"
	"time"

	"github.com/vavallee/hoplight/internal/events"
	"github.com/vavallee/hoplight/internal/meshcore/client"
	"github.com/vavallee/hoplight/internal/meshcore/packet"
	"github.com/vavallee/hoplight/internal/meshcore/protocol"
	"github.com/vavallee/hoplight/internal/store"
)

func jsonMarshal(v any) ([]byte, error) { return json.Marshal(v) }

// pushWorker processes pushes sequentially. It may issue radio commands
// (the read loop that delivered the push keeps running independently).
func (s *Service) pushWorker(ctx context.Context, cli *client.Client, pushes <-chan []byte) {
	for {
		select {
		case <-ctx.Done():
			return
		case f := <-pushes:
			s.safely("radio push", f, func() { s.handlePush(ctx, cli, f) })
		}
	}
}

// safely runs fn, which handles bytes received over the air, and turns a
// panic into a log line naming those bytes.
func (s *Service) safely(what string, input []byte, fn func()) {
	defer func() {
		if v := recover(); v != nil {
			s.log.Error("panic handling "+what, "panic", v, "input", hex.EncodeToString(input), "stack", string(debug.Stack()))
		}
	}()
	fn()
}

func (s *Service) handlePush(ctx context.Context, cli *client.Client, f []byte) {
	switch f[0] {
	case protocol.PushMsgWaiting:
		s.drainMessages(ctx, cli)
	case protocol.PushLogRxData:
		lr, err := protocol.ParseLogRx(f)
		if err != nil {
			return
		}
		s.ingestPacket(ctx, lr.Raw, &lr.SNR, &lr.RSSI, time.Now())
	case protocol.PushAdvert, protocol.PushPathUpdated:
		if len(f) < 33 {
			return
		}
		var pub [32]byte
		copy(pub[:], f[1:33])
		s.refreshContact(ctx, cli, pub)
	case protocol.PushNewAdvert:
		c, err := protocol.ParseContact(f)
		if err != nil {
			return
		}
		rc := radioContact(c)
		lat, lon := latLon(rc.Lat, rc.Lon)
		sc, _, err := s.store.AdvertSeen(ctx, rc.PublicKey, rc.Name, rc.Type, rc.LastAdvert, lat, lon, nil, nil, -1)
		if err == nil {
			s.bus.Publish(events.ContactUpserted, sc)
		}
	case protocol.PushContactDeleted:
		if len(f) >= 33 {
			key := hex.EncodeToString(f[1:33])
			_ = s.store.SetContactOnRadio(ctx, key, false)
			if c, err := s.store.ContactByKey(ctx, key); err == nil {
				s.bus.Publish(events.ContactUpserted, c)
			}
		}
	case protocol.PushContactsFull:
		s.bus.Publish(events.LogLine, map[string]string{"level": "warn", "msg": "radio contact table is full; new adverts are not being stored on the radio"})
	case protocol.PushSendConfirmed:
		sc, err := protocol.ParseSendConfirmed(f)
		if err == nil {
			s.lateAck(ctx, sc)
		}
	case protocol.PushControlData:
		cd, err := protocol.ParseControlData(f)
		if err != nil {
			return
		}
		if dr, err := protocol.ParseDiscoverResp(cd.Payload); err == nil {
			s.bus.Publish(events.DiscoverResponse, map[string]any{"node": dr, "rx_snr": cd.SNR, "rx_rssi": cd.RSSI})
		}
	case protocol.PushTraceData:
		if td, err := protocol.ParseTraceData(f); err == nil {
			s.bus.Publish(events.TraceResult, td)
		}
	}
}

func latLon(lat, lon float64) (*float64, *float64) {
	if lat == 0 && lon == 0 {
		return nil, nil
	}
	return &lat, &lon
}

func (s *Service) refreshContact(ctx context.Context, cli *client.Client, pub [32]byte) {
	f, err := cli.Do(ctx, protocol.WithKey(protocol.CmdGetContactByKey, pub))
	if err != nil {
		return
	}
	c, err := protocol.ParseContact(f)
	if err != nil {
		return
	}
	sc, err := s.store.UpsertRadioContact(ctx, radioContact(c))
	if err == nil {
		s.bus.Publish(events.ContactUpserted, sc)
	}
}

// drainMessages pops the radio's offline queue until it is empty.
func (s *Service) drainMessages(ctx context.Context, cli *client.Client) {
	s.mu.Lock()
	if s.syncing {
		s.resync = true
		s.mu.Unlock()
		return
	}
	s.syncing = true
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		s.syncing = false
		again := s.resync
		s.resync = false
		s.mu.Unlock()
		if again {
			s.drainMessages(ctx, cli)
		}
	}()
	for i := 0; i < 1000 && ctx.Err() == nil; i++ {
		f, err := cli.Do(ctx, protocol.Simple(protocol.CmdSyncNextMessage))
		if err != nil {
			s.log.Warn("sync next message", "err", err)
			return
		}
		if f[0] == protocol.RespNoMoreMessages {
			return
		}
		// The first drain runs outside the push worker, so each message is
		// guarded here.
		s.safely("queued message", f, func() { s.ingestQueued(ctx, f) })
	}
}

func (s *Service) ingestQueued(ctx context.Context, f []byte) {
	switch f[0] {
	case protocol.RespContactMsgRecv, protocol.RespContactMsgRecvV3:
		if m, err := protocol.ParseContactMsg(f); err == nil {
			s.ingestDM(ctx, m)
		}
	case protocol.RespChannelMsgRecv, protocol.RespChannelMsgRecvV3:
		if m, err := protocol.ParseChannelMsg(f); err == nil {
			s.ingestChannelMsg(ctx, m)
		}
	case protocol.RespChannelDataRecv:
		// Channel datagrams (app-defined data types) are not surfaced yet.
	}
}

func textDigest(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:6])
}

func pathLenPtr(pl byte) *int {
	if pl == protocol.OutPathUnknown { // arrived direct
		return nil
	}
	h := protocol.PathHops(pl)
	if h < 0 {
		return nil
	}
	return &h
}

func (s *Service) ingestDM(ctx context.Context, m *protocol.ContactMsg) {
	prefix := hex.EncodeToString(m.SenderPrefix)
	key, name := prefix, ""
	if cs, err := s.store.ContactsByPrefix(ctx, prefix); err == nil && len(cs) > 0 {
		key, name = cs[0].PublicKey, cs[0].Name
	}
	if m.TxtType == protocol.TxtCLIData {
		// Remote CLI reply: hand to the waiting request if it carries our
		// correlation prefix; otherwise surface to admins only. Never stored
		// as a message: replies can contain secrets and messages are
		// readable by every role.
		if s.deliverCLI(key, m.Text) {
			return
		}
		s.bus.PublishPerm(events.RepeaterCLIReply, "repeater:admin", map[string]any{"public_key": key, "name": name, "reply": m.Text, "ts": m.SenderTS})
		return
	}
	msg := &store.Message{Kind: "dm", Conversation: key, Direction: "in", SenderKey: key, SenderName: name, Text: m.Text,
		TxtType: int(m.TxtType), SenderTimestamp: int64(m.SenderTS), SNR: m.SNR, PathLen: pathLenPtr(m.PathLen), Status: "received"}
	if m.TxtType == protocol.TxtSignedPlain && len(m.AuthorPrefix) == 4 {
		ap := hex.EncodeToString(m.AuthorPrefix)
		msg.SenderKey, msg.SenderName = ap, ""
		// Four bytes can match more than one contact; name none rather than
		// guess.
		if cs, err := s.store.ContactsByPrefix(ctx, ap); err == nil && len(cs) == 1 {
			msg.SenderKey, msg.SenderName = cs[0].PublicKey, cs[0].Name
		}
	}
	dedupe := fmt.Sprintf("dm:%s:%s:%d:%s", key, msg.SenderKey, m.SenderTS, textDigest(m.Text))
	stored, isNew, err := s.store.InsertMessage(ctx, msg, dedupe)
	if err != nil {
		s.log.Error("store dm", "err", err)
		return
	}
	// A nil path length means the message arrived by direct routing.
	hops := pathLenPtr(m.PathLen)
	if isNew {
		if self := s.State().Self; self != nil && hops != nil && len(key) >= 2 {
			since := time.Now().Add(-time.Minute).UnixMilli()
			if err := s.store.LinkDMPacket(ctx, stored.ID, key[:2], self.PublicKeyHex[:2], *hops, since); err != nil {
				s.log.Warn("link dm packet", "err", err)
			}
		}
		s.publishMessage(ctx, events.MessageNew, stored)
	}
	// The reading is the sender's own only if no repeater relayed it.
	snr := m.SNR
	if hops == nil || *hops != 0 {
		snr = nil
	}
	_ = s.store.TouchContactHeard(ctx, key, snr, nil, hops)
}

func (s *Service) ingestChannelMsg(ctx context.Context, m *protocol.ChannelMsg) {
	ch, err := s.store.ChannelByRadioIndex(ctx, int(m.Channel))
	if err != nil {
		s.log.Warn("channel message for unknown slot", "slot", m.Channel)
		return
	}
	s.storeChannelMessage(ctx, ch, m.Sender, m.Text, m.SenderTS, m.SNR, nil, pathLenPtr(m.PathLen), "")
}

func (s *Service) storeChannelMessage(ctx context.Context, ch *store.Channel, sender, text string, ts uint32, snr *float64, rssi *int, hops *int, path string) (*store.Message, bool) {
	// Anyone with the channel key can write any sender name, so a heard
	// message is never taken as our own by name. An echo of one we sent has
	// the same dedupe key as the stored "out" row and only adds to its count.
	msg := &store.Message{Kind: "channel", Conversation: fmt.Sprint(ch.ID), Direction: "in", SenderName: sender, Text: text,
		SenderTimestamp: int64(ts), SNR: snr, RSSI: rssi, PathLen: hops, Path: path, Status: "received"}
	dedupe := fmt.Sprintf("ch:%d:%d:%s:%s", ch.ID, ts, sender, textDigest(text))
	stored, isNew, err := s.store.InsertMessage(ctx, msg, dedupe)
	if err != nil {
		s.log.Error("store channel msg", "err", err)
		return nil, false
	}
	if isNew {
		s.publishMessage(ctx, events.MessageNew, stored)
	} else {
		// Another copy (relayed via a different path, or our own message
		// echoed back by a repeater): surface the updated heard count.
		s.publishMessage(ctx, events.MessageUpdated, stored)
	}
	return stored, isNew
}

// ingestPacket stores and decodes one over-the-air packet.
func (s *Service) ingestPacket(ctx context.Context, raw []byte, snr *float64, rssi *int, at time.Time) {
	p, err := packet.Parse(raw)
	rec := &store.Packet{ReceivedAt: at.UnixMilli(), SNR: snr, RSSI: rssi, Raw: raw}
	if err != nil {
		rec.Hash = fmt.Sprintf("%X", sha256.Sum256(raw))[:16]
		rec.Summary = "unparseable: " + err.Error()
		rec.PayloadType = -1
		_, _, _ = s.store.InsertPacket(ctx, rec)
		return
	}
	rec.Hash = p.Hash
	rec.RouteType = p.Route
	rec.PayloadType = p.Type
	rec.PathLen = p.PathHops
	rec.Path = strings.Join(p.PathHex(), ",")

	d := s.decode(ctx, p, snr, rssi)
	rec.Summary = d.summary
	rec.SrcHash, rec.DstHash = d.src, d.dst
	rec.Decrypted = d.decrypted
	if p.Type == packet.TypeTxtMsg {
		d.messageID = s.dmForPacket(ctx, p.Hash, d.src, d.dst, at)
	}
	rec.MessageID = d.messageID
	id, dup, err := s.store.InsertPacket(ctx, rec)
	if err != nil {
		if ctx.Err() == nil {
			s.log.Error("store packet", "err", err)
		}
		return
	}
	rec.ID = id
	rec.Duplicate = dup
	rec.RawHex = hex.EncodeToString(raw)
	s.annotate(s.Resolver(ctx), rec)
	s.bus.Publish(events.PacketRx, PacketEvent{Packet: rec, Route: packet.RouteName(p.Route), Type: packet.TypeName(p.Type), Hops: p.PathHex(), HashSize: p.PathHashSize, Detail: d.detail})
	// The message was published before this copy was stored.
	if d.messageID != nil {
		if m, err := s.store.MessageByID(ctx, *d.messageID); err == nil {
			s.publishMessage(ctx, events.MessageUpdated, m)
		}
	}
}

// PacketEvent is the payload of events.PacketRx.
type PacketEvent struct {
	*store.Packet
	Route    string   `json:"route"`
	Type     string   `json:"type"`
	Hops     []string `json:"hops"`
	HashSize int      `json:"hash_size"`
	Detail   any      `json:"detail,omitempty"`
}

type decoded struct {
	summary   string
	src, dst  string
	decrypted bool
	messageID *int64
	detail    any
}

// contactLabel names the node behind a key prefix as "name (prefix)", so the
// summary keeps the hash that is actually on the air. The companion radio is
// not in its own contact list and is matched against its self key. A prefix
// that matches more than one node, or none, stays bare.
func (s *Service) contactLabel(ctx context.Context, prefix string) string {
	prefix = strings.ToLower(prefix)
	var names []string
	if self := s.State().Self; self != nil && prefix != "" && strings.HasPrefix(self.PublicKeyHex, prefix) {
		names = append(names, self.Name)
	}
	if cs, err := s.store.ContactsByPrefix(ctx, prefix); err == nil {
		for _, c := range cs {
			names = append(names, c.Name)
		}
	}
	if len(names) != 1 || names[0] == "" {
		return prefix
	}
	return names[0] + " (" + prefix + ")"
}

func (s *Service) decode(ctx context.Context, p *packet.Packet, snr *float64, rssi *int) decoded {
	var d decoded
	switch p.Type {
	case packet.TypeAdvert:
		a, err := packet.DecodeAdvert(p.Payload)
		if err != nil {
			d.summary = "ADVERT (malformed)"
			return d
		}
		d.detail = a
		d.src = a.PublicKey[:2]
		if !a.SigValid {
			d.summary = fmt.Sprintf("ADVERT %q — INVALID SIGNATURE", a.Name)
			return d
		}
		d.decrypted = true
		d.summary = fmt.Sprintf("ADVERT %s (%s)", a.Name, protocol.AdvTypeName(byte(a.NodeType))) //nolint:gosec
		hops := p.PathHops
		// A relayed advert's reading belongs to the last repeater.
		ownSNR, ownRSSI := snr, rssi
		if hops > 0 {
			ownSNR, ownRSSI = nil, nil
		}
		c, isNew, err := s.store.AdvertSeen(ctx, a.PublicKey, a.Name, a.NodeType, int64(a.Timestamp), a.Lat, a.Lon, ownSNR, ownRSSI, hops)
		if err == nil {
			s.bus.Publish(events.ContactUpserted, c)
			if isNew {
				s.bus.Publish(events.AdvertHeard, map[string]any{"contact": c, "new": true})
			}
		}
		_ = s.store.InsertAdvertObservation(ctx, store.AdvertObservation{
			PublicKey: a.PublicKey, HeardAt: time.Now().UnixMilli(), AdvertTS: int64(a.Timestamp), RouteType: p.Route,
			PathLen: p.PathHops, Path: strings.Join(p.PathHex(), ","), HashSize: p.PathHashSize, SNR: snr, RSSI: rssi,
		}, a.Lat, a.Lon)
	case packet.TypeGrpTxt, packet.TypeGrpData:
		g, err := packet.SplitGroup(p.Payload)
		if err != nil {
			d.summary = packet.TypeName(p.Type) + " (malformed)"
			return d
		}
		d.dst = fmt.Sprintf("%02x", g.ChannelHash)
		s.keysMu.RLock()
		cands := s.channels[g.ChannelHash]
		s.keysMu.RUnlock()
		for i := range cands {
			ch := cands[i]
			pt, err := packet.MACThenDecrypt(ch.Secret, g.MAC, g.CT)
			if err != nil {
				continue
			}
			d.decrypted = true
			if p.Type == packet.TypeGrpData {
				d.summary = fmt.Sprintf("GRP_DATA %s", ch.Name)
				return d
			}
			gt, err := packet.ParseGroupText(pt)
			if err != nil || gt.TxtType != 0 {
				continue
			}
			d.detail = gt
			d.summary = fmt.Sprintf("%s %s: %s", ch.Name, gt.Sender, gt.Text)
			hops := p.PathHops
			if m, _ := s.storeChannelMessage(ctx, &ch, gt.Sender, gt.Text, gt.Timestamp, snr, rssi, &hops, strings.Join(p.PathHex(), ",")); m != nil {
				d.messageID = &m.ID
			}
			return d
		}
		d.summary = fmt.Sprintf("%s channel %02x (no key)", packet.TypeName(p.Type), g.ChannelHash)
	case packet.TypeTxtMsg, packet.TypeReq, packet.TypeResponse, packet.TypePath:
		dg, err := packet.SplitDatagram(p.Payload)
		if err != nil {
			d.summary = packet.TypeName(p.Type) + " (malformed)"
			return d
		}
		d.src, d.dst = fmt.Sprintf("%02x", dg.Src), fmt.Sprintf("%02x", dg.Dest)
		d.summary = fmt.Sprintf("%s %s → %s", packet.TypeName(p.Type), s.contactLabel(ctx, d.src), s.contactLabel(ctx, d.dst))
	case packet.TypeAnonReq:
		a, err := packet.SplitAnonReq(p.Payload)
		if err != nil {
			d.summary = "ANON_REQ (malformed)"
			return d
		}
		src := hex.EncodeToString(a.SenderPub[:])
		d.src, d.dst = src[:2], fmt.Sprintf("%02x", a.Dest)
		d.summary = fmt.Sprintf("ANON_REQ %s → %s", s.contactLabel(ctx, src[:12]), s.contactLabel(ctx, d.dst))
	case packet.TypeAck:
		if len(p.Payload) >= 4 {
			d.summary = fmt.Sprintf("ACK %s", hex.EncodeToString(p.Payload[:4]))
		}
	case packet.TypeTrace:
		if t, err := packet.DecodeTrace(p); err == nil {
			d.detail = t
			d.summary = fmt.Sprintf("TRACE %s snr=%v", strings.Join(t.Route, ">"), t.SNRs)
		}
	case packet.TypeControl:
		if c, err := packet.DecodeControl(p.Payload); err == nil {
			d.detail = c
			switch c.SubType {
			case 0x80:
				d.summary = "DISCOVER request"
			case 0x90:
				d.summary = fmt.Sprintf("DISCOVER response from %s: %s, heard at %.1f dB", s.contactLabel(ctx, c.Key), protocol.AdvTypeName(byte(c.NodeType)), c.SNR) //nolint:gosec
			default:
				d.summary = fmt.Sprintf("CONTROL 0x%02x", c.SubType)
			}
		}
	default:
		d.summary = packet.TypeName(p.Type)
	}
	return d
}

// lateAck marks a DM delivered when an ACK arrives after its sender
// stopped waiting (or for messages sent before a restart).
func (s *Service) lateAck(ctx context.Context, sc *protocol.SendConfirmed) {
	var id int64
	err := s.store.DB.QueryRowContext(ctx, `SELECT id FROM messages WHERE ack_crc = ? AND direction = 'out' AND status != 'delivered' ORDER BY id DESC LIMIT 1`, int64(sc.AckCRC)).Scan(&id)
	if err != nil {
		return
	}
	m, err := s.store.MessageByID(ctx, id)
	if err != nil {
		return
	}
	_ = s.store.UpdateMessageStatus(ctx, id, "delivered", nil, m.Attempt)
	if m, err = s.store.MessageByID(ctx, id); err == nil {
		s.publishMessage(ctx, events.MessageUpdated, m)
	}
}
