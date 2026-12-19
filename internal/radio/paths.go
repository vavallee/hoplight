// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package radio

import (
	"context"
	"encoding/hex"
	"time"

	"github.com/vavallee/hoplight/internal/hops"
	"github.com/vavallee/hoplight/internal/meshcore/packet"
	"github.com/vavallee/hoplight/internal/store"
)

// resolverTTL bounds how stale path resolution may be: building it reads the
// contact list and recent observations, too much to do for every packet.
const resolverTTL = 15 * time.Second

func (s *Service) selfNode() hops.Self {
	self := s.State().Self
	if self == nil {
		return hops.Self{}
	}
	return hops.Self{Key: self.PublicKeyHex, Lat: self.Lat, Lon: self.Lon}
}

// Resolver returns a recent path resolver. It is never nil.
func (s *Service) Resolver(ctx context.Context) *hops.Resolver {
	self := s.selfNode()
	s.resolverMu.Lock()
	defer s.resolverMu.Unlock()
	if s.resolver != nil && time.Since(s.resolverAt) < resolverTTL {
		return s.resolver
	}
	r, err := hops.Load(ctx, s.store, self, s.cfg.MaxHopKM)
	if err != nil {
		if ctx.Err() == nil {
			s.log.Warn("build path resolver", "err", err)
		}
		if s.resolver != nil {
			return s.resolver
		}
		return hops.New(nil, self, s.cfg.MaxHopKM)
	}
	// Before the radio reports itself there is nothing to anchor on.
	if self.Key != "" {
		s.resolver, s.resolverAt = r, time.Now()
	}
	return r
}

// annotate fills in who sent a packet and who relayed it.
func (s *Service) annotate(r *hops.Resolver, p *store.Packet) {
	if p.PayloadType == packet.TypeAdvert && p.Decrypted {
		if pkt, err := packet.Parse(p.Raw); err == nil {
			if a, err := packet.DecodeAdvert(pkt.Payload); err == nil && a.SigValid {
				p.Origin = a.PublicKey
			}
		}
	}
	p.Resolved = r.Path(store.SplitPath(p.Path, p.PathLen), p.Origin)
}

// AnnotatePackets resolves the paths of stored packets for display.
func (s *Service) AnnotatePackets(ctx context.Context, ps []store.Packet) {
	r := s.Resolver(ctx)
	for i := range ps {
		s.annotate(r, &ps[i])
	}
}

// AttachPaths fills in every known path of each message.
func (s *Service) AttachPaths(ctx context.Context, ms ...*store.Message) {
	ids := make([]int64, len(ms))
	for i, m := range ms {
		ids[i] = m.ID
	}
	raw, err := s.store.MessagePaths(ctx, ids)
	if err != nil {
		if ctx.Err() == nil {
			s.log.Warn("message paths", "err", err)
		}
		return
	}
	r := s.Resolver(ctx)
	for _, m := range ms {
		origin := ""
		if m.Direction == "in" && len(m.SenderKey) == hex.EncodedLen(32) {
			origin = m.SenderKey
		}
		m.Paths = nil
		for _, c := range raw[m.ID] {
			// Our own message comes back from a repeater: the path starts here.
			m.Paths = append(m.Paths, store.MessagePath{PacketID: c.PacketID, ReceivedAt: c.ReceivedAt, SNR: c.SNR, RSSI: c.RSSI, Hops: r.Path(c.Hashes, origin)})
		}
	}
}

func (s *Service) publishMessage(ctx context.Context, event string, m *store.Message) {
	s.AttachPaths(ctx, m)
	s.bus.Publish(event, m)
}

// dmForPacket finds the message a TXT_MSG packet carries: an earlier copy's,
// or the one we just sent that a repeater is echoing.
func (s *Service) dmForPacket(ctx context.Context, hash, src, dst string, at time.Time) *int64 {
	if id, ok := s.store.LinkedMessage(ctx, hash, at.Add(-10*time.Minute).UnixMilli()); ok {
		return &id
	}
	self := s.State().Self
	if self == nil || src != self.PublicKeyHex[:2] {
		return nil
	}
	if id, ok := s.store.RecentOutgoingDM(ctx, dst, at.Add(-time.Minute).UnixMilli()); ok {
		return &id
	}
	return nil
}
