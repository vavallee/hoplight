// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package radio

import (
	"context"
	"crypto/rand"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/vavallee/hoplight/internal/events"
	"github.com/vavallee/hoplight/internal/meshcore/client"
	"github.com/vavallee/hoplight/internal/meshcore/packet"
	"github.com/vavallee/hoplight/internal/meshcore/protocol"
	"github.com/vavallee/hoplight/internal/meshcore/transport"
	"github.com/vavallee/hoplight/internal/store"
)

// ErrInvalid wraps caller errors (HTTP 400).
type ErrInvalid struct{ Msg string }

func (e *ErrInvalid) Error() string { return e.Msg }

func invalid(format string, a ...any) error { return &ErrInvalid{Msg: fmt.Sprintf(format, a...)} }

func parseKey(key string) ([32]byte, error) {
	var k [32]byte
	b, err := hex.DecodeString(strings.TrimSpace(key))
	if err != nil || len(b) != 32 {
		return k, invalid("public key must be 64 hex characters")
	}
	copy(k[:], b)
	return k, nil
}

func randU32() uint32 {
	var b [4]byte
	_, _ = rand.Read(b[:])
	return binary.LittleEndian.Uint32(b[:])
}

// ChannelView is the API shape of a channel.
type ChannelView struct {
	store.Channel
	Secret string `json:"secret,omitempty"`
	Public bool   `json:"public"`
}

func channelView(c *store.Channel, reveal bool) ChannelView {
	v := ChannelView{Channel: *c, Public: string(c.Secret) == string(protocol.PublicChannelSecret[:])}
	if reveal || v.Public {
		v.Secret = hex.EncodeToString(c.Secret)
	}
	return v
}

// ChannelView exposes channelView to the API.
func (s *Service) ChannelView(c *store.Channel, reveal bool) ChannelView {
	return channelView(c, reveal)
}

// --- radio configuration ----------------------------------------------------

// Config is the editable companion configuration.
type Config struct {
	Name           *string  `json:"name,omitempty"`
	Lat            *float64 `json:"lat,omitempty"`
	Lon            *float64 `json:"lon,omitempty"`
	TxPower        *int     `json:"tx_power,omitempty"`
	FreqKHz        *uint32  `json:"freq_khz,omitempty"`
	BandwidthHz    *uint32  `json:"bandwidth_hz,omitempty"`
	SF             *uint8   `json:"sf,omitempty"`
	CR             *uint8   `json:"cr,omitempty"`
	ClientRepeat   *bool    `json:"client_repeat,omitempty"`
	ManualAdd      *bool    `json:"manual_add_contacts,omitempty"`
	TelemetryBase  *uint8   `json:"telemetry_base,omitempty"`
	TelemetryLoc   *uint8   `json:"telemetry_loc,omitempty"`
	TelemetryEnv   *uint8   `json:"telemetry_env,omitempty"`
	AdvertLocShare *bool    `json:"advert_loc_share,omitempty"`
	MultiAcks      *uint8   `json:"multi_acks,omitempty"`
	PathHashMode   *uint8   `json:"path_hash_mode,omitempty"`
}

// ApplyConfig writes changed fields to the radio and refreshes self info.
func (s *Service) ApplyConfig(ctx context.Context, c Config) error {
	cli, err := s.client()
	if err != nil {
		return err
	}
	st := s.State()
	self, dev := st.Self, st.Device
	if self == nil {
		return ErrNotConnected
	}
	do := func(f []byte) error { _, err := cli.Do(ctx, f); return err }
	if c.Name != nil {
		n := strings.TrimSpace(*c.Name)
		if n == "" || strings.ContainsAny(n, "[]\\:,?*") {
			return invalid("name must be non-empty and must not contain [ ] \\ : , ? *")
		}
		if err := do(protocol.SetAdvertName(n)); err != nil {
			return fmt.Errorf("set name: %w", err)
		}
	}
	if c.Lat != nil || c.Lon != nil {
		lat, lon := self.Lat, self.Lon
		if c.Lat != nil {
			lat = *c.Lat
		}
		if c.Lon != nil {
			lon = *c.Lon
		}
		if lat < -90 || lat > 90 || lon < -180 || lon > 180 {
			return invalid("latitude/longitude out of range")
		}
		if err := do(protocol.SetAdvertLatLon(lat, lon)); err != nil {
			return fmt.Errorf("set location: %w", err)
		}
	}
	if c.TxPower != nil {
		if *c.TxPower < -9 || *c.TxPower > int(self.MaxTxPower) {
			return invalid("tx power must be between -9 and %d dBm", self.MaxTxPower)
		}
		if err := do(protocol.SetTxPower(int8(*c.TxPower))); err != nil { //nolint:gosec
			return fmt.Errorf("set tx power: %w", err)
		}
	}
	if c.FreqKHz != nil || c.BandwidthHz != nil || c.SF != nil || c.CR != nil || c.ClientRepeat != nil {
		f, bw, sf, cr := self.FreqKHz, self.BandwidthHz, self.SF, self.CR
		repeat := dev != nil && dev.ClientRepeat
		if c.FreqKHz != nil {
			f = *c.FreqKHz
		}
		if c.BandwidthHz != nil {
			bw = *c.BandwidthHz
		}
		if c.SF != nil {
			sf = *c.SF
		}
		if c.CR != nil {
			cr = *c.CR
		}
		if c.ClientRepeat != nil {
			repeat = *c.ClientRepeat
		}
		if f < 150000 || f > 2500000 || bw < 7000 || bw > 500000 || sf < 5 || sf > 12 || cr < 5 || cr > 8 {
			return invalid("radio parameters out of range (freq 150-2500 MHz, bw 7-500 kHz, sf 5-12, cr 5-8)")
		}
		if repeat {
			if err := s.checkRepeatFreq(ctx, cli, f); err != nil {
				return err
			}
		}
		if err := do(protocol.SetRadioParams(f, bw, sf, cr, repeat)); err != nil {
			return fmt.Errorf("set radio params: %w", err)
		}
	}
	if c.ManualAdd != nil || c.TelemetryBase != nil || c.TelemetryLoc != nil || c.TelemetryEnv != nil || c.AdvertLocShare != nil || c.MultiAcks != nil {
		p := protocol.OtherParams{ManualAddContacts: self.ManualAdd, TelemetryBase: self.TelemetryBase, TelemetryLoc: self.TelemetryLoc,
			TelemetryEnv: self.TelemetryEnv, AdvertLocShare: self.AdvertLocShare, MultiAcks: self.MultiAcks}
		if c.ManualAdd != nil {
			p.ManualAddContacts = *c.ManualAdd
		}
		if c.TelemetryBase != nil {
			p.TelemetryBase = *c.TelemetryBase
		}
		if c.TelemetryLoc != nil {
			p.TelemetryLoc = *c.TelemetryLoc
		}
		if c.TelemetryEnv != nil {
			p.TelemetryEnv = *c.TelemetryEnv
		}
		if c.AdvertLocShare != nil {
			p.AdvertLocShare = *c.AdvertLocShare
		}
		if c.MultiAcks != nil {
			p.MultiAcks = *c.MultiAcks
		}
		if p.TelemetryBase > 2 || p.TelemetryLoc > 2 || p.TelemetryEnv > 2 {
			return invalid("telemetry modes must be 0 (deny), 1 (per-contact) or 2 (allow all)")
		}
		if err := do(protocol.SetOtherParams(p)); err != nil {
			return fmt.Errorf("set other params: %w", err)
		}
	}
	if c.PathHashMode != nil {
		if *c.PathHashMode > 2 {
			return invalid("path hash mode must be 0, 1 or 2")
		}
		if dev == nil || dev.FirmwareVerCode < 10 {
			return invalid("path hash mode needs companion firmware protocol v10 or newer")
		}
		if err := do(protocol.SetPathHashMode(*c.PathHashMode)); err != nil {
			return fmt.Errorf("set path hash mode: %w", err)
		}
	}
	return s.refreshInfo(ctx, cli)
}

// AllowedRepeatFreq returns the frequency ranges the firmware allows client
// repeat on (CMD_GET_ALLOWED_REPEAT_FREQ).
func (s *Service) AllowedRepeatFreq(ctx context.Context) ([]protocol.FreqRange, error) {
	cli, err := s.client()
	if err != nil {
		return nil, err
	}
	f, err := cli.Do(ctx, protocol.Simple(protocol.CmdGetAllowedRepeatFreq))
	if err != nil {
		return nil, err
	}
	return protocol.ParseAllowedRepeatFreq(f)
}

// checkRepeatFreq refuses a client repeat frequency outside the ranges the
// firmware reports. Firmware that does not know the command, or that reports
// no ranges, is left to judge the setting itself.
func (s *Service) checkRepeatFreq(ctx context.Context, cli *client.Client, freqKHz uint32) error {
	f, err := cli.Do(ctx, protocol.Simple(protocol.CmdGetAllowedRepeatFreq))
	if err != nil {
		var de *protocol.DeviceError
		if errors.As(err, &de) {
			return nil
		}
		return err
	}
	ranges, err := protocol.ParseAllowedRepeatFreq(f)
	if err != nil || len(ranges) == 0 || protocol.FreqAllowed(ranges, freqKHz) {
		return nil
	}
	parts := make([]string, len(ranges))
	for i, r := range ranges {
		parts[i] = mhz(r.LowKHz)
		if r.HighKHz != r.LowKHz {
			parts[i] += "-" + mhz(r.HighKHz)
		}
	}
	return invalid("client repeat is not allowed at %s MHz; this firmware allows %s MHz", mhz(freqKHz), strings.Join(parts, ", "))
}

func mhz(kHz uint32) string { return fmt.Sprintf("%d.%03d", kHz/1000, kHz%1000) }

func (s *Service) refreshInfo(ctx context.Context, cli *client.Client) error {
	f, err := cli.Do(ctx, protocol.AppStart("HopLight"))
	if err != nil {
		return err
	}
	self, err := protocol.ParseSelfInfo(f)
	if err != nil {
		return err
	}
	f, err = cli.Do(ctx, protocol.DeviceQuery(3))
	if err != nil {
		return err
	}
	dev, err := protocol.ParseDeviceInfo(f)
	if err != nil {
		return err
	}
	s.setState(func(st *State) { st.Self = self; st.Device = dev })
	s.bus.Publish(events.RadioInfo, map[string]any{"device": dev, "self": self})
	return nil
}

// Advanced returns tuning params, custom vars and auto-add config.
func (s *Service) Advanced(ctx context.Context) (map[string]any, error) {
	cli, err := s.client()
	if err != nil {
		return nil, err
	}
	out := map[string]any{}
	if f, err := cli.Do(ctx, protocol.Simple(protocol.CmdGetTuningParams)); err == nil {
		if t, err := protocol.ParseTuningParams(f); err == nil {
			out["tuning"] = t
		}
	}
	if f, err := cli.Do(ctx, protocol.Simple(protocol.CmdGetCustomVars)); err == nil {
		out["custom_vars"] = protocol.ParseCustomVars(f)
	}
	if f, err := cli.Do(ctx, protocol.Simple(protocol.CmdGetAutoaddConfig)); err == nil && len(f) >= 3 {
		out["autoadd"] = protocol.AutoaddConfig{Config: f[1], MaxHops: f[2]}
	}
	if f, err := cli.Do(ctx, protocol.Simple(protocol.CmdGetDefaultFloodScope)); err == nil && len(f) >= 1 {
		// A reply with no name and key means no default scope is set.
		scope := ""
		if len(f) >= 32 {
			scope = strings.TrimRight(string(f[1:32]), "\x00")
		}
		out["default_flood_scope"] = scope
	}
	if f, err := cli.Do(ctx, protocol.Simple(protocol.CmdGetBattAndStorage)); err == nil {
		if b, err := protocol.ParseBattStorage(f); err == nil {
			out["battery"] = b
			s.setState(func(st *State) { st.Battery = b })
		}
	}
	return out, nil
}

// SendAdvert transmits a self advert.
func (s *Service) SendAdvert(ctx context.Context, flood bool) error {
	cli, err := s.client()
	if err != nil {
		return err
	}
	if err := s.pace(ctx); err != nil {
		return err
	}
	_, err = cli.Do(ctx, protocol.SendSelfAdvert(flood))
	return err
}

// Reboot reboots the radio (no reply is sent; the session will drop).
func (s *Service) Reboot() error {
	cli, err := s.client()
	if err != nil {
		return err
	}
	return cli.Send(protocol.Reboot())
}

const errClockUnsynced = "the server clock is not synchronised, and a radio set ahead cannot be set back"

// SyncClock sets the radio clock to the host clock.
func (s *Service) SyncClock(ctx context.Context) error {
	cli, err := s.client()
	if err != nil {
		return err
	}
	if !s.clockSynced() {
		return invalid("%s", errClockUnsynced)
	}
	_, err = cli.Do(ctx, protocol.SetDeviceTime(uint32(time.Now().Unix()))) //nolint:gosec
	var de *protocol.DeviceError
	if errors.As(err, &de) && de.Code == protocol.ErrIllegalArg {
		return invalid("the radio clock is ahead of the server clock; the companion protocol cannot set it backwards")
	}
	return err
}

// ExportPrivateKey returns the radio's 64-byte expanded private key.
func (s *Service) ExportPrivateKey(ctx context.Context) ([]byte, error) {
	cli, err := s.client()
	if err != nil {
		return nil, err
	}
	f, err := cli.Do(ctx, protocol.Simple(protocol.CmdExportPrivateKey))
	if err != nil {
		return nil, err
	}
	if f[0] == protocol.RespDisabled {
		return nil, invalid("private key export is disabled in this firmware build")
	}
	if f[0] != protocol.RespPrivateKey || len(f) < 65 {
		return nil, errors.New("unexpected reply to private key export")
	}
	return append([]byte(nil), f[1:65]...), nil
}

// ImportPrivateKey replaces the radio identity.
func (s *Service) ImportPrivateKey(ctx context.Context, prv []byte) error {
	if len(prv) != 64 {
		return invalid("private key must be 64 bytes (128 hex characters) in MeshCore's expanded form")
	}
	cli, err := s.client()
	if err != nil {
		return err
	}
	var k [64]byte
	copy(k[:], prv)
	f, err := cli.Do(ctx, protocol.ImportPrivateKey(k))
	if err != nil {
		return err
	}
	if f[0] == protocol.RespDisabled {
		return invalid("private key import is disabled in this firmware build")
	}
	return s.refreshInfo(ctx, cli)
}

// CompanionCLI runs a command on the companion's own text CLI (fw v14+).
func (s *Service) CompanionCLI(ctx context.Context, cmd string) (string, error) {
	cli, err := s.client()
	if err != nil {
		return "", err
	}
	if dev := s.State().Device; dev == nil || dev.FirmwareVerCode < 14 {
		return "", invalid("the companion CLI needs firmware protocol v14 or newer")
	}
	f, err := cli.Do(ctx, protocol.RunCLICommand(cmd))
	if err != nil {
		return "", err
	}
	if f[0] != protocol.RespCLIReply {
		return "", errors.New("unexpected reply")
	}
	return string(f[1:]), nil
}

// --- contacts ---------------------------------------------------------------

// ensureOnRadio makes sure the radio stores the contact (needed before any
// DM/login/request to it), evicting the least recently seen non-favourite
// contact if the table is full.
func (s *Service) ensureOnRadio(ctx context.Context, cli *client.Client, c *store.Contact) error {
	if c.OnRadio {
		return nil
	}
	pub, err := parseKey(c.PublicKey)
	if err != nil {
		return err
	}
	// The stored path may be long out of date, and requests to repeaters have
	// no flood fallback, so the first one floods and learns the path again.
	pc := &protocol.Contact{PublicKey: pub, Type: byte(c.Type), Flags: byte(c.Flags), OutPathLen: protocol.OutPathUnknown, Name: c.Name, //nolint:gosec
		LastAdvert: uint32(c.LastAdvert), LastMod: uint32(time.Now().Unix())} //nolint:gosec
	if c.Lat != nil {
		pc.Lat, pc.Lon = *c.Lat, *c.Lon
	}
	for attempt := 0; attempt < 2; attempt++ {
		_, err = cli.Do(ctx, protocol.EncodeContact(pc))
		var de *protocol.DeviceError
		if err == nil {
			return s.store.SetContactOnRadio(ctx, c.PublicKey, true)
		}
		if !errors.As(err, &de) || de.Code != protocol.ErrTableFull {
			return err
		}
		var victim string
		qerr := s.store.DB.QueryRowContext(ctx, `SELECT public_key FROM contacts WHERE on_radio = 1 AND favorite = 0 ORDER BY last_seen ASC LIMIT 1`).Scan(&victim)
		if qerr != nil {
			return invalid("the radio contact table is full and every stored contact is a favourite")
		}
		vk, _ := parseKey(victim)
		if _, err := cli.Do(ctx, protocol.WithKey(protocol.CmdRemoveContact, vk)); err != nil {
			return err
		}
		_ = s.store.SetContactOnRadio(ctx, victim, false)
		s.log.Info("evicted contact from radio to make room", "evicted", victim[:12], "for", c.PublicKey[:12])
	}
	return err
}

func (s *Service) contactForOp(ctx context.Context, key string) (*client.Client, *store.Contact, [32]byte, error) {
	var pub [32]byte
	cli, err := s.client()
	if err != nil {
		return nil, nil, pub, err
	}
	pub, err = parseKey(key)
	if err != nil {
		return nil, nil, pub, err
	}
	c, err := s.store.ContactByKey(ctx, key)
	if err != nil {
		return nil, nil, pub, invalid("unknown contact")
	}
	if err := s.ensureOnRadio(ctx, cli, c); err != nil {
		return nil, nil, pub, err
	}
	return cli, c, pub, nil
}

// RemoveContact deletes a contact from the radio and the database.
func (s *Service) RemoveContact(ctx context.Context, key string) error {
	pub, err := parseKey(key)
	if err != nil {
		return err
	}
	if cli, err := s.client(); err == nil {
		if _, err := cli.Do(ctx, protocol.WithKey(protocol.CmdRemoveContact, pub)); err != nil {
			var de *protocol.DeviceError
			if !errors.As(err, &de) || de.Code != protocol.ErrNotFound {
				return err
			}
		}
	}
	if err := s.store.DeleteContact(ctx, key); err != nil {
		return err
	}
	s.bus.Publish(events.ContactDeleted, map[string]string{"public_key": strings.ToLower(key)})
	return nil
}

// ResetPath forces the next send to the contact to flood.
func (s *Service) ResetPath(ctx context.Context, key string) error {
	cli, _, pub, err := s.contactForOp(ctx, key)
	if err != nil {
		return err
	}
	if _, err := cli.Do(ctx, protocol.WithKey(protocol.CmdResetPath, pub)); err != nil {
		return err
	}
	s.refreshContact(ctx, cli, pub)
	return nil
}

// SetPath sets a manual out path (hop hashes, all the same size 1..3).
func (s *Service) SetPath(ctx context.Context, key string, hops []string) error {
	cli, c, pub, err := s.contactForOp(ctx, key)
	if err != nil {
		return err
	}
	var path []byte
	size := 0
	for _, h := range hops {
		b, err := hex.DecodeString(h)
		if err != nil || len(b) < 1 || len(b) > 3 || (size != 0 && len(b) != size) {
			return invalid("hops must be hex prefixes of equal size (1-3 bytes)")
		}
		size = len(b)
		path = append(path, b...)
	}
	if size == 0 {
		size = 1
	}
	enc, err := protocol.EncodePathLen(len(hops), size)
	if err != nil {
		return invalid("%v", err)
	}
	pc := &protocol.Contact{PublicKey: pub, Type: byte(c.Type), Flags: byte(c.Flags), OutPathLen: enc, OutPath: path, Name: c.Name, //nolint:gosec
		LastAdvert: uint32(c.LastAdvert), LastMod: uint32(time.Now().Unix())} //nolint:gosec
	if c.Lat != nil {
		pc.Lat, pc.Lon = *c.Lat, *c.Lon
	}
	if _, err := cli.Do(ctx, protocol.EncodeContact(pc)); err != nil {
		return err
	}
	s.refreshContact(ctx, cli, pub)
	return nil
}

// SetFavorite updates the favourite flag locally and on the radio.
func (s *Service) SetFavorite(ctx context.Context, key string, fav bool) error {
	if err := s.store.UpdateContactMeta(ctx, key, &fav, nil, nil); err != nil {
		return err
	}
	c, err := s.store.ContactByKey(ctx, key)
	if err != nil {
		return err
	}
	if cli, err := s.client(); err == nil && c.OnRadio {
		// Change the flag on the radio's own record, so that a path it has
		// learned since the last sync is not overwritten by the stored one.
		pub, _ := parseKey(key)
		f, err := cli.Do(ctx, protocol.WithKey(protocol.CmdGetContactByKey, pub))
		if err != nil {
			return err
		}
		pc, err := protocol.ParseContact(f)
		if err != nil {
			return err
		}
		pc.Flags &^= protocol.ContactFlagFavorite
		if fav {
			pc.Flags |= protocol.ContactFlagFavorite
		}
		// The stored advert time may be lower than the radio's, if the
		// node's clock went back; writing it lets the radio hear it again.
		pc.LastAdvert = uint32(c.LastAdvert)   //nolint:gosec
		pc.LastMod = uint32(time.Now().Unix()) //nolint:gosec
		if _, err := cli.Do(ctx, protocol.EncodeContact(pc)); err != nil {
			return err
		}
		s.refreshContact(ctx, cli, pub)
	}
	if c, err := s.store.ContactByKey(ctx, key); err == nil {
		s.bus.Publish(events.ContactUpserted, c)
	}
	return nil
}

// ExportContact returns the signed advert packet for a contact (or self when
// key is empty), shareable as meshcore://<hex>.
func (s *Service) ExportContact(ctx context.Context, key string) ([]byte, error) {
	cli, err := s.client()
	if err != nil {
		return nil, err
	}
	var frame []byte
	if key == "" {
		frame = protocol.ExportContact(nil)
	} else {
		pub, err := parseKey(key)
		if err != nil {
			return nil, err
		}
		frame = protocol.ExportContact(&pub)
	}
	f, err := cli.Do(ctx, frame)
	if err != nil {
		return nil, err
	}
	if f[0] != protocol.RespExportContact {
		return nil, errors.New("unexpected reply")
	}
	return append([]byte(nil), f[1:]...), nil
}

// ImportContact imports a signed advert packet (meshcore://<hex> card).
func (s *Service) ImportContact(ctx context.Context, raw []byte) (*store.Contact, error) {
	p, err := packet.Parse(raw)
	if err != nil || p.Type != packet.TypeAdvert {
		return nil, invalid("not a MeshCore advert packet")
	}
	if len(raw) >= transport.MaxFrame {
		return nil, invalid("the contact card is %d bytes; the radio accepts at most %d", len(raw), transport.MaxFrame-1)
	}
	a, err := packet.DecodeAdvert(p.Payload)
	if err != nil || !a.SigValid {
		return nil, invalid("advert signature is invalid")
	}
	if cli, err := s.client(); err == nil {
		if _, err := cli.Do(ctx, protocol.ImportContact(raw)); err != nil {
			return nil, err
		}
	}
	c, _, err := s.store.AdvertSeen(ctx, a.PublicKey, a.Name, a.NodeType, int64(a.Timestamp), a.Lat, a.Lon, nil, nil, -1)
	if err == nil {
		s.bus.Publish(events.ContactUpserted, c)
	}
	return c, err
}

// AddContactManual adds a contact by key (meshcore://contact/add form).
func (s *Service) AddContactManual(ctx context.Context, key, name string, typ int) (*store.Contact, error) {
	if _, err := parseKey(key); err != nil {
		return nil, err
	}
	if typ < 1 || typ > 4 {
		return nil, invalid("type must be 1 (chat), 2 (repeater), 3 (room) or 4 (sensor)")
	}
	c, _, err := s.store.AdvertSeen(ctx, key, name, typ, 0, nil, nil, nil, nil, -1)
	if err != nil {
		return nil, err
	}
	if cli, err := s.client(); err == nil {
		if err := s.ensureOnRadio(ctx, cli, c); err != nil {
			return nil, err
		}
	}
	c, err = s.store.ContactByKey(ctx, key)
	if err == nil {
		s.bus.Publish(events.ContactUpserted, c)
	}
	return c, err
}

// --- messaging --------------------------------------------------------------

// SendDM queues a direct message and returns it immediately; delivery
// (ACK, retries, flood fallback) proceeds in the background and is reported
// via message.updated events.
func (s *Service) SendDM(ctx context.Context, key, text string, userID int64) (*store.Message, error) {
	text = strings.TrimRight(text, "\r\n")
	if text == "" {
		return nil, invalid("message is empty")
	}
	if !utf8.ValidString(text) {
		return nil, invalid("message must be valid UTF-8")
	}
	if len(text) > protocol.MaxTextLen {
		return nil, invalid("message is %d bytes; the limit is %d", len(text), protocol.MaxTextLen)
	}
	cli, c, pub, err := s.contactForOp(ctx, key)
	if err != nil {
		return nil, err
	}
	self := s.State().Self
	ts := uint32(time.Now().Unix()) //nolint:gosec
	uid := userID
	m := &store.Message{Kind: "dm", Conversation: c.PublicKey, Direction: "out", Text: text, SenderTimestamp: int64(ts), Status: "sending", SentByUserID: &uid}
	if self != nil {
		m.SenderKey, m.SenderName = self.PublicKeyHex, self.Name
	}
	stored, _, err := s.store.InsertMessage(ctx, m, fmt.Sprintf("out:%s:%d:%s", c.PublicKey, ts, textDigest(text)))
	if err != nil {
		return nil, err
	}
	s.publishMessage(ctx, events.MessageNew, stored)
	go s.deliverDM(context.WithoutCancel(ctx), cli, stored.ID, pub, ts, text)
	return stored, nil
}

func (s *Service) deliverDM(ctx context.Context, cli *client.Client, id int64, pub [32]byte, ts uint32, text string) {
	const maxAttempts = 3
	// The ACK push can reach the waiter before this goroutine has recorded
	// the SENT tag, so every ACK CRC seen while waiting is remembered and
	// checked again once the tag is known.
	var mu sync.Mutex
	acks := map[uint32]bool{}
	seen := map[uint32]bool{}
	wait, cancel := cli.Waiter(func(f []byte) bool {
		if f[0] != protocol.PushSendConfirmed {
			return false
		}
		sc, err := protocol.ParseSendConfirmed(f)
		if err != nil {
			return false
		}
		mu.Lock()
		defer mu.Unlock()
		seen[sc.AckCRC] = true
		return acks[sc.AckCRC]
	})
	defer cancel()
	update := func(status string, ack *uint32, attempt int) {
		_ = s.store.UpdateMessageStatus(ctx, id, status, ack, attempt)
		if m, err := s.store.MessageByID(ctx, id); err == nil {
			s.publishMessage(ctx, events.MessageUpdated, m)
		}
	}
	for attempt := 0; attempt < maxAttempts; attempt++ {
		if attempt == maxAttempts-1 {
			// Last resort: drop the learned path and flood.
			if _, err := cli.Do(ctx, protocol.WithKey(protocol.CmdResetPath, pub)); err != nil {
				s.log.Debug("reset path before flood retry", "err", err)
			}
		}
		frame, err := protocol.SendTxtMsg(protocol.TxtPlain, byte(attempt), ts, pub[:6], text) //nolint:gosec
		if err != nil {
			update("failed", nil, attempt)
			return
		}
		f, err := cli.Do(ctx, frame)
		if err != nil {
			s.log.Warn("send dm", "err", err, "attempt", attempt)
			update("failed", nil, attempt)
			return
		}
		sent, err := protocol.ParseSent(f)
		if err != nil {
			update("failed", nil, attempt)
			return
		}
		mu.Lock()
		acks[sent.Tag] = true
		already := seen[sent.Tag]
		mu.Unlock()
		ack := sent.Tag
		if already {
			update("delivered", &ack, attempt)
			return
		}
		update("sent", &ack, attempt)
		timeout := time.Duration(float64(sent.TimeoutMS)*1.2)*time.Millisecond + time.Second
		if timeout < 3*time.Second {
			timeout = 3 * time.Second
		}
		if _, err := wait(ctx, timeout); err == nil {
			update("delivered", nil, attempt)
			return
		} else if errors.Is(err, client.ErrClosed) {
			update("failed", nil, attempt)
			return
		}
	}
	update("failed", nil, maxAttempts-1)
}

// SendChannel sends a channel message, loading the channel into a radio
// slot first if needed.
func (s *Service) SendChannel(ctx context.Context, channelID int64, text string, userID int64) (*store.Message, error) {
	text = strings.TrimRight(text, "\r\n")
	if text == "" || !utf8.ValidString(text) {
		return nil, invalid("message must be non-empty UTF-8")
	}
	cli, err := s.client()
	if err != nil {
		return nil, err
	}
	self := s.State().Self
	if self == nil {
		return nil, ErrNotConnected
	}
	if max := protocol.MaxTextLen - len(self.Name) - 2; len(text) > max {
		return nil, invalid("message is %d bytes; with your node name the limit is %d", len(text), max)
	}
	ch, err := s.store.ChannelByID(ctx, channelID)
	if err != nil {
		return nil, invalid("unknown channel")
	}
	idx, err := s.loadChannel(ctx, cli, ch)
	if err != nil {
		return nil, err
	}
	ts := uint32(time.Now().Unix()) //nolint:gosec
	uid := userID
	m := &store.Message{Kind: "channel", Conversation: fmt.Sprint(ch.ID), Direction: "out", SenderKey: self.PublicKeyHex, SenderName: self.Name,
		Text: text, SenderTimestamp: int64(ts), Status: "sending", SentByUserID: &uid}
	// The row goes in before the frame goes out, under the dedupe key the RX
	// path computes, so a repeater echo that beats us back is counted as a heard
	// copy of this row instead of being stored as an incoming message.
	stored, _, err := s.store.InsertMessage(ctx, m, fmt.Sprintf("ch:%d:%d:%s:%s", ch.ID, ts, self.Name, textDigest(text)))
	if err != nil {
		return nil, err
	}
	s.publishMessage(ctx, events.MessageNew, stored)
	status := "sent"
	_, sendErr := cli.Do(ctx, protocol.SendChannelTxtMsg(byte(idx), ts, text)) //nolint:gosec
	if sendErr != nil {
		status = "failed"
	}
	if err := s.store.UpdateMessageStatus(ctx, stored.ID, status, nil, 0); err != nil && sendErr == nil {
		return nil, err
	}
	if latest, err := s.store.MessageByID(ctx, stored.ID); err == nil {
		stored = latest
		s.publishMessage(ctx, events.MessageUpdated, stored)
	}
	if sendErr != nil {
		return nil, sendErr
	}
	return stored, nil
}

// loadChannel returns the radio slot holding ch, loading it into a free (or
// least recently used, never slot 0) slot if necessary.
func (s *Service) loadChannel(ctx context.Context, cli *client.Client, ch *store.Channel) (int, error) {
	s.slotMu.Lock()
	defer s.slotMu.Unlock()
	if ch.RadioIndex != nil {
		return *ch.RadioIndex, nil
	}
	dev := s.State().Device
	max := 8
	if dev != nil && dev.MaxChannels > 0 {
		max = dev.MaxChannels
	}
	chs, err := s.store.ListChannels(ctx)
	if err != nil {
		return 0, err
	}
	used := map[int]int64{}
	for _, c := range chs {
		if c.RadioIndex != nil {
			used[*c.RadioIndex] = c.ID
		}
	}
	slot := -1
	for i := 0; i < max; i++ {
		if _, ok := used[i]; !ok {
			slot = i
			break
		}
	}
	if slot < 0 {
		// Evict the slot whose channel was least recently active.
		var lru int
		err := s.store.DB.QueryRowContext(ctx, `SELECT c.radio_index FROM channels c LEFT JOIN messages m ON m.kind = 'channel' AND m.conversation = CAST(c.id AS TEXT)
			WHERE c.radio_index IS NOT NULL AND c.radio_index > 0 GROUP BY c.id ORDER BY COALESCE(MAX(m.id), 0) ASC LIMIT 1`).Scan(&lru)
		if err != nil {
			return 0, invalid("no radio channel slot available")
		}
		slot = lru
	}
	var secret [16]byte
	copy(secret[:], ch.Secret)
	if _, err := cli.Do(ctx, protocol.SetChannel(byte(slot), ch.Name, secret)); err != nil { //nolint:gosec
		return 0, err
	}
	if err := s.store.SetChannelRadioIndex(ctx, ch.ID, &slot); err != nil {
		return 0, err
	}
	return slot, nil
}

// AddChannel creates a channel from a name and either an explicit 16-byte
// secret or, for "#name", the derived hashtag key. It is loaded on the radio
// when a slot is free.
func (s *Service) AddChannel(ctx context.Context, name string, secretHex string) (*store.Channel, error) {
	name = strings.TrimSpace(name)
	if name == "" || len(name) > 31 {
		return nil, invalid("channel name must be 1-31 bytes")
	}
	var secret []byte
	if secretHex != "" {
		b, err := hex.DecodeString(strings.TrimSpace(secretHex))
		if err != nil || len(b) != 16 {
			return nil, invalid("secret must be 32 hex characters (16 bytes)")
		}
		secret = b
	} else {
		if !strings.HasPrefix(name, "#") {
			return nil, invalid("give a secret, or use a #hashtag name to derive the public hashtag key")
		}
		k := packet.HashtagChannelKey(name)
		secret = k[:]
	}
	ch, err := s.store.UpsertChannel(ctx, name, secret, int(packet.ChannelHash(secret)), nil)
	if err != nil {
		return nil, err
	}
	if cli, err := s.client(); err == nil {
		if _, err := s.loadChannel(ctx, cli, ch); err != nil {
			s.log.Info("channel stored but not loaded on radio", "err", err)
		}
		ch, _ = s.store.ChannelByID(ctx, ch.ID)
	}
	_ = s.loadKeyring(ctx)
	s.bus.Publish(events.ChannelUpserted, channelView(ch, false))
	return ch, nil
}

// RemoveChannel deletes a channel and clears its radio slot.
func (s *Service) RemoveChannel(ctx context.Context, id int64) error {
	ch, err := s.store.ChannelByID(ctx, id)
	if err != nil {
		return invalid("unknown channel")
	}
	if string(ch.Secret) == string(protocol.PublicChannelSecret[:]) {
		return invalid("the Public channel cannot be removed")
	}
	if ch.RadioIndex != nil {
		cli, err := s.client()
		if err != nil {
			return err
		}
		if _, err := cli.Do(ctx, protocol.SetChannel(byte(*ch.RadioIndex), "", [16]byte{})); err != nil { //nolint:gosec
			return err
		}
	}
	if err := s.store.DeleteChannel(ctx, id); err != nil {
		return err
	}
	_ = s.loadKeyring(ctx)
	s.bus.Publish(events.ChannelDeleted, map[string]int64{"id": id})
	return nil
}

// ErrNoAdvertPath means the radio has no recorded advert path for the key.
var ErrNoAdvertPath = errors.New("no advert path recorded for this contact")

// AdvertPath returns the path the radio last received an advert from key over
// (CMD_GET_ADVERT_PATH). The radio keeps these in a small table that does not
// depend on the contact table.
func (s *Service) AdvertPath(ctx context.Context, key string) (*protocol.AdvertPath, error) {
	cli, err := s.client()
	if err != nil {
		return nil, err
	}
	pub, err := parseKey(key)
	if err != nil {
		return nil, err
	}
	f, err := cli.Do(ctx, protocol.GetAdvertPath(pub))
	if err != nil {
		var de *protocol.DeviceError
		if errors.As(err, &de) && de.Code == protocol.ErrNotFound {
			return nil, ErrNoAdvertPath
		}
		return nil, err
	}
	return protocol.ParseAdvertPath(f)
}

// AdvancedConfig is the editable part of Advanced. Nil fields are left as the
// radio has them.
type AdvancedConfig struct {
	RxDelayBase       *float64 `json:"rx_delay_base,omitempty"`
	AirtimeFactor     *float64 `json:"airtime_factor,omitempty"`
	AutoaddConfig     *uint8   `json:"autoadd_config,omitempty"`
	AutoaddMaxHops    *uint8   `json:"autoadd_max_hops,omitempty"`
	DefaultFloodScope *string  `json:"default_flood_scope,omitempty"` // "" clears
}

// autoaddKnownBits are the bits MeshCore v1.19.0 acts on: overwrite oldest,
// chat, repeater, room server and sensor.
const autoaddKnownBits = 0x1F

// maxTuning bounds the tuning values. The radio stores milli-units in 32 bits,
// and no useful setting is near this.
const maxTuning = 1000

// SetAdvanced writes tuning parameters, auto-add configuration and the default
// flood scope (CMD_SET_TUNING_PARAMS, CMD_SET_AUTOADD_CONFIG,
// CMD_SET_DEFAULT_FLOOD_SCOPE). Every value is checked before anything is sent.
// The tuning and auto-add commands each carry both of their values, so a field
// left nil is read back from the radio and sent unchanged.
func (s *Service) SetAdvanced(ctx context.Context, c AdvancedConfig) error {
	tuning := c.RxDelayBase != nil || c.AirtimeFactor != nil
	autoadd := c.AutoaddConfig != nil || c.AutoaddMaxHops != nil
	if !tuning && !autoadd && c.DefaultFloodScope == nil {
		return invalid("nothing to change")
	}
	for name, v := range map[string]*float64{"rx_delay_base": c.RxDelayBase, "airtime_factor": c.AirtimeFactor} {
		if v != nil && !(*v >= 0 && *v <= maxTuning) {
			return invalid("%s must be between 0 and %d", name, maxTuning)
		}
	}
	if c.AutoaddConfig != nil && *c.AutoaddConfig&^autoaddKnownBits != 0 {
		return invalid("autoadd_config uses bits 0 to 4 (0x01 overwrite oldest, 0x02 chat, 0x04 repeater, 0x08 room server, 0x10 sensor)")
	}
	if c.AutoaddMaxHops != nil && *c.AutoaddMaxHops > 64 {
		return invalid("autoadd_max_hops must be between 0 and 64")
	}
	var scope string
	if c.DefaultFloodScope != nil {
		scope = strings.TrimSpace(*c.DefaultFloodScope)
		if scope == "" && *c.DefaultFloodScope != "" {
			return invalid("default flood scope is only whitespace; send an empty string to clear it")
		}
		if len(scope) > 30 || strings.ContainsRune(scope, 0) {
			return invalid("default flood scope must be at most 30 bytes with no NUL")
		}
	}
	cli, err := s.client()
	if err != nil {
		return err
	}
	var applied []string
	if tuning {
		f, err := cli.Do(ctx, protocol.Simple(protocol.CmdGetTuningParams))
		if err != nil {
			return fmt.Errorf("get tuning params: %w", err)
		}
		t, err := protocol.ParseTuningParams(f)
		if err != nil {
			return fmt.Errorf("get tuning params: %w", err)
		}
		if c.RxDelayBase != nil {
			t.RxDelayBase = *c.RxDelayBase
		}
		if c.AirtimeFactor != nil {
			t.AirtimeFactor = *c.AirtimeFactor
		}
		if _, err := cli.Do(ctx, protocol.SetTuningParams(t.RxDelayBase, t.AirtimeFactor)); err != nil {
			return fmt.Errorf("set tuning params: %w", err)
		}
		applied = append(applied, "tuning")
	}
	if autoadd {
		f, err := cli.Do(ctx, protocol.Simple(protocol.CmdGetAutoaddConfig))
		if err != nil {
			return partialFailure(fmt.Errorf("get autoadd config: %w", err), applied)
		}
		if len(f) < 3 {
			return partialFailure(errors.New("get autoadd config: short reply"), applied)
		}
		cfg, hops := f[1], f[2]
		if c.AutoaddConfig != nil {
			cfg = *c.AutoaddConfig
		}
		if c.AutoaddMaxHops != nil {
			hops = *c.AutoaddMaxHops
		}
		if _, err := cli.Do(ctx, protocol.SetAutoaddConfig(cfg, hops)); err != nil {
			return partialFailure(fmt.Errorf("set autoadd config: %w", err), applied)
		}
		applied = append(applied, "auto-add")
	}
	if c.DefaultFloodScope != nil {
		var key [16]byte
		if scope != "" {
			key = packet.RegionKey(scope)
		}
		if _, err := cli.Do(ctx, protocol.SetDefaultFloodScope(scope, key)); err != nil {
			return partialFailure(fmt.Errorf("set default flood scope: %w", err), applied)
		}
	}
	return nil
}

// partialFailure says which parts of a SetAdvanced request the radio had
// already accepted when a later one failed; they are not rolled back.
func partialFailure(err error, applied []string) error {
	if len(applied) == 0 {
		return err
	}
	return fmt.Errorf("%w (already applied: %s)", err, strings.Join(applied, ", "))
}
