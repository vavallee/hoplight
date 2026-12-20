// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package store

import (
	"context"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
)

// Contact is a known mesh node.
type Contact struct {
	PublicKey      string   `json:"public_key"`
	Name           string   `json:"name"`
	Type           int      `json:"type"`
	TypeName       string   `json:"type_name"`
	Flags          int      `json:"flags"`
	OutPathLen     int      `json:"out_path_len"` // -1 = unknown (flood)
	OutPath        string   `json:"out_path"`
	LastAdvert     int64    `json:"last_advert"`
	Lat            *float64 `json:"lat"`
	Lon            *float64 `json:"lon"`
	LastMod        int64    `json:"lastmod"`
	FirstSeen      int64    `json:"first_seen"`
	LastSeen       int64    `json:"last_seen"`
	OnRadio        bool     `json:"on_radio"`
	Favorite       bool     `json:"favorite"`
	Blocked        bool     `json:"blocked"`
	Notes          string   `json:"notes"`
	LastSNR        *float64 `json:"last_snr"`
	LastRSSI       *int     `json:"last_rssi"`
	LastHops       *int     `json:"last_hops"`
	HasAdminSecret bool     `json:"has_saved_password"`
}

const contactCols = `public_key, name, type, flags, out_path_len, out_path, last_advert, lat, lon, lastmod, first_seen, last_seen, on_radio, favorite, blocked, notes, last_snr, last_rssi, last_hops, admin_secret IS NOT NULL`

func scanContact(row interface{ Scan(...any) error }) (*Contact, error) {
	var c Contact
	var lat, lon, snr sql.NullFloat64
	var rssi, hops sql.NullInt64
	err := row.Scan(&c.PublicKey, &c.Name, &c.Type, &c.Flags, &c.OutPathLen, &c.OutPath, &c.LastAdvert, &lat, &lon, &c.LastMod,
		&c.FirstSeen, &c.LastSeen, &c.OnRadio, &c.Favorite, &c.Blocked, &c.Notes, &snr, &rssi, &hops, &c.HasAdminSecret)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if lat.Valid && lon.Valid && !(lat.Float64 == 0 && lon.Float64 == 0) {
		c.Lat, c.Lon = &lat.Float64, &lon.Float64
	}
	if snr.Valid {
		c.LastSNR = &snr.Float64
	}
	if rssi.Valid {
		v := int(rssi.Int64)
		c.LastRSSI = &v
	}
	if hops.Valid {
		v := int(hops.Int64)
		c.LastHops = &v
	}
	c.TypeName = typeName(c.Type)
	return &c, nil
}

func typeName(t int) string {
	switch t {
	case 1:
		return "chat"
	case 2:
		return "repeater"
	case 3:
		return "room"
	case 4:
		return "sensor"
	}
	return "unknown"
}

// ContactFromRadio is the subset of fields the radio reports.
type ContactFromRadio struct {
	PublicKey  string
	Name       string
	Type       int
	Flags      int
	OutPathLen int
	OutPath    string
	LastAdvert int64
	Lat, Lon   float64
	LastMod    int64
}

const radioRecordChanged = `(excluded.lastmod != contacts.lastmod OR contacts.lastmod = 0)`

// UpsertRadioContact merges a contact record read from the radio.
func (s *Store) UpsertRadioContact(ctx context.Context, c ContactFromRadio) (*Contact, error) {
	ts := now().Unix()
	var lat, lon any
	if c.Lat != 0 || c.Lon != 0 {
		lat, lon = c.Lat, c.Lon
	}
	_, err := s.DB.ExecContext(ctx, `INSERT INTO contacts(public_key, name, type, flags, out_path_len, out_path, last_advert, lat, lon, lastmod, first_seen, last_seen, advert_seen, on_radio, favorite)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,1,?)
		-- What the radio learned from adverts is taken only when its record
		-- has changed since the last sync. A record it has not touched can be
		-- older than what was heard here, from a node whose clock went back.
		ON CONFLICT(public_key) DO UPDATE SET flags = excluded.flags,
			out_path_len = excluded.out_path_len, out_path = excluded.out_path,
			name = CASE WHEN `+radioRecordChanged+` THEN excluded.name ELSE contacts.name END,
			type = CASE WHEN `+radioRecordChanged+` THEN excluded.type ELSE contacts.type END,
			last_advert = CASE WHEN `+radioRecordChanged+` THEN MAX(contacts.last_advert, excluded.last_advert) ELSE contacts.last_advert END,
			lat = CASE WHEN `+radioRecordChanged+` THEN COALESCE(excluded.lat, contacts.lat) ELSE contacts.lat END,
			lon = CASE WHEN `+radioRecordChanged+` THEN COALESCE(excluded.lon, contacts.lon) ELSE contacts.lon END,
			last_seen = CASE WHEN `+radioRecordChanged+` THEN MAX(contacts.last_seen, excluded.last_seen) ELSE contacts.last_seen END,
			advert_seen = CASE WHEN `+radioRecordChanged+` THEN MAX(contacts.advert_seen, excluded.advert_seen) ELSE contacts.advert_seen END,
			lastmod = excluded.lastmod, on_radio = 1, favorite = excluded.favorite`,
		strings.ToLower(c.PublicKey), c.Name, c.Type, c.Flags, c.OutPathLen, c.OutPath, c.LastAdvert, lat, lon, c.LastMod, ts, c.LastAdvert, c.LastAdvert, c.Flags&1)
	if err != nil {
		return nil, err
	}
	if err := s.recordContactPath(ctx, c.PublicKey, c.OutPathLen, c.OutPath, nowMS()); err != nil {
		return nil, err
	}
	return s.ContactByKey(ctx, c.PublicKey)
}

// advertCurrent holds, in the upsert below, when the incoming advert describes
// the node as it is now. A contact added by hand has no advert time (0) and
// never counts as having been heard.
const advertCurrent = `(excluded.last_advert >= contacts.last_advert OR (excluded.last_advert > 0 AND
	(contacts.last_advert > excluded.last_seen + 86400 OR excluded.last_seen - contacts.advert_seen > 259200)))`

// AdvertSeen records a verified advert heard over the air (RX log).
func (s *Store) AdvertSeen(ctx context.Context, key, name string, typ int, advertTS int64, lat, lon *float64, snr *float64, rssi *int, hops int) (*Contact, bool, error) {
	ts := now().Unix()
	key = strings.ToLower(key)
	var existed int
	if err := s.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM contacts WHERE public_key = ?`, key).Scan(&existed); err != nil {
		return nil, false, err
	}
	// A negative count means the adverts came from the radio, which does not
	// say how far they travelled.
	var hopCount any
	if hops >= 0 {
		hopCount = hops
	}
	_, err := s.DB.ExecContext(ctx, `INSERT INTO contacts(public_key, name, type, last_advert, lat, lon, first_seen, last_seen, advert_seen, last_snr, last_rssi, last_hops)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
		ON CONFLICT(public_key) DO UPDATE SET
			-- An advert older than the newest one seen is normally a replay or
			-- a late copy and says nothing current about the node. It is taken
			-- as current if the stored time is more than a day in the future,
			-- or no advert has been applied for three days, because its clock may
			-- have gone back (a reboot without a battery-backed clock).
			name = CASE WHEN `+advertCurrent+` AND excluded.name != '' THEN excluded.name ELSE contacts.name END,
			type = CASE WHEN `+advertCurrent+` THEN excluded.type ELSE contacts.type END,
			last_advert = CASE WHEN `+advertCurrent+` THEN excluded.last_advert ELSE contacts.last_advert END,
			lat = CASE WHEN `+advertCurrent+` THEN COALESCE(excluded.lat, contacts.lat) ELSE contacts.lat END,
			lon = CASE WHEN `+advertCurrent+` THEN COALESCE(excluded.lon, contacts.lon) ELSE contacts.lon END,
			-- A second copy of the same advert does not move last_seen.
			last_seen = CASE WHEN `+advertCurrent+` AND excluded.last_advert != contacts.last_advert THEN excluded.last_seen ELSE contacts.last_seen END,
			advert_seen = CASE WHEN `+advertCurrent+` AND excluded.last_advert != contacts.last_advert THEN excluded.advert_seen ELSE contacts.advert_seen END,
			last_snr = CASE WHEN `+advertCurrent+` THEN COALESCE(excluded.last_snr, contacts.last_snr) ELSE contacts.last_snr END,
			last_rssi = CASE WHEN `+advertCurrent+` THEN COALESCE(excluded.last_rssi, contacts.last_rssi) ELSE contacts.last_rssi END,
			last_hops = CASE WHEN `+advertCurrent+` THEN COALESCE(excluded.last_hops, contacts.last_hops) ELSE contacts.last_hops END`,
		key, name, typ, advertTS, nullFloat(lat), nullFloat(lon), ts, ts, ts, nullFloat(snr), nullInt(rssi), hopCount)
	if err != nil {
		return nil, false, err
	}
	if hops >= 0 {
		if err := s.notePacketHops(ctx, key, hops, ts*1000); err != nil {
			return nil, false, err
		}
	}
	c, err := s.ContactByKey(ctx, key)
	return c, existed == 0, err
}

// TouchContactHeard sets last_seen, and the signal figures that are given,
// when something from a node shows it is alive.
func (s *Store) TouchContactHeard(ctx context.Context, key string, snr *float64, rssi *int, hops *int) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE contacts SET last_seen = ?, last_snr = COALESCE(?, last_snr), last_rssi = COALESCE(?, last_rssi), last_hops = COALESCE(?, last_hops) WHERE public_key = ?`,
		now().Unix(), nullFloat(snr), nullInt(rssi), nullInt(hops), strings.ToLower(key))
	if err != nil || hops == nil {
		return err
	}
	return s.notePacketHops(ctx, key, *hops, nowMS())
}

// ContactByKey loads a contact by full key.
func (s *Store) ContactByKey(ctx context.Context, key string) (*Contact, error) {
	return scanContact(s.DB.QueryRowContext(ctx, `SELECT `+contactCols+` FROM contacts WHERE public_key = ?`, strings.ToLower(key)))
}

// ContactsByPrefix returns contacts whose key starts with prefix (hex).
func (s *Store) ContactsByPrefix(ctx context.Context, prefix string) ([]Contact, error) {
	prefix = strings.ToLower(prefix)
	if _, err := hex.DecodeString(prefix); err != nil || prefix == "" {
		return nil, errors.New("invalid key prefix")
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT `+contactCols+` FROM contacts WHERE public_key >= ? AND public_key < ? ORDER BY last_seen DESC`, prefix, prefix+"g")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return collectContacts(rows)
}

func collectContacts(rows *sql.Rows) ([]Contact, error) {
	out := []Contact{}
	for rows.Next() {
		c, err := scanContact(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *c)
	}
	return out, rows.Err()
}

// ContactFilter narrows ListContacts.
type ContactFilter struct {
	Type      int // 0 = any
	Query     string
	OnRadio   *bool
	SinceSecs int64 // last_seen within
	Limit     int
}

// likeLiteral makes s match only itself inside a LIKE ... ESCAPE '\' pattern.
var likeLiteral = strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace

// ListContacts returns contacts, most recently seen first.
func (s *Store) ListContacts(ctx context.Context, f ContactFilter) ([]Contact, error) {
	q := `SELECT ` + contactCols + ` FROM contacts WHERE 1=1`
	args := []any{}
	if f.Type > 0 {
		q += ` AND type = ?`
		args = append(args, f.Type)
	}
	if f.Query != "" {
		q += ` AND (name LIKE ? ESCAPE '\' OR public_key LIKE ? ESCAPE '\')`
		args = append(args, "%"+likeLiteral(f.Query)+"%", likeLiteral(strings.ToLower(f.Query))+"%")
	}
	if f.OnRadio != nil {
		q += ` AND on_radio = ?`
		args = append(args, *f.OnRadio)
	}
	if f.SinceSecs > 0 {
		q += ` AND last_seen >= ?`
		args = append(args, now().Unix()-f.SinceSecs)
	}
	// Contacts someone chose come first, so that a limit cuts off only
	// contacts that were merely heard.
	q += ` ORDER BY favorite DESC, on_radio DESC, last_seen DESC`
	if f.Limit > 0 {
		q += fmt.Sprintf(" LIMIT %d", f.Limit)
	}
	rows, err := s.DB.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return collectContacts(rows)
}

// SetContactOnRadio marks whether the radio currently stores the contact.
func (s *Store) SetContactOnRadio(ctx context.Context, key string, on bool) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE contacts SET on_radio = ? WHERE public_key = ?`, on, strings.ToLower(key))
	return err
}

// ClearOnRadio marks every contact as not on the radio (before a full sync).
func (s *Store) ClearOnRadio(ctx context.Context) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE contacts SET on_radio = 0`)
	return err
}

// UpdateContactMeta changes local-only attributes.
func (s *Store) UpdateContactMeta(ctx context.Context, key string, favorite, blocked *bool, notes *string) error {
	key = strings.ToLower(key)
	if favorite != nil {
		if _, err := s.DB.ExecContext(ctx, `UPDATE contacts SET favorite = ? WHERE public_key = ?`, *favorite, key); err != nil {
			return err
		}
	}
	if blocked != nil {
		if _, err := s.DB.ExecContext(ctx, `UPDATE contacts SET blocked = ? WHERE public_key = ?`, *blocked, key); err != nil {
			return err
		}
	}
	if notes != nil {
		if _, err := s.DB.ExecContext(ctx, `UPDATE contacts SET notes = ? WHERE public_key = ?`, *notes, key); err != nil {
			return err
		}
	}
	return nil
}

// SetContactPath updates the stored out path.
func (s *Store) SetContactPath(ctx context.Context, key string, pathLen int, path string) error {
	res, err := s.DB.ExecContext(ctx, `UPDATE contacts SET out_path_len = ?, out_path = ? WHERE public_key = ?`, pathLen, path, strings.ToLower(key))
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return nil
	}
	return s.recordContactPath(ctx, key, pathLen, path, nowMS())
}

// DeleteContact removes a contact.
func (s *Store) DeleteContact(ctx context.Context, key string) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM contacts WHERE public_key = ?`, strings.ToLower(key))
	return err
}

// SetAdminSecret stores (or clears, if nil) an encrypted repeater password.
func (s *Store) SetAdminSecret(ctx context.Context, key string, password *string) error {
	var v any
	if password != nil {
		v = s.Box.Seal([]byte(*password))
	}
	_, err := s.DB.ExecContext(ctx, `UPDATE contacts SET admin_secret = ? WHERE public_key = ?`, v, strings.ToLower(key))
	return err
}

// AdminSecret returns the saved password, if any.
func (s *Store) AdminSecret(ctx context.Context, key string) (string, bool, error) {
	var b []byte
	err := s.DB.QueryRowContext(ctx, `SELECT admin_secret FROM contacts WHERE public_key = ?`, strings.ToLower(key)).Scan(&b)
	if err != nil || b == nil {
		return "", false, err
	}
	pt, err := s.Box.Open(b)
	if err != nil {
		return "", false, err
	}
	return string(pt), true, nil
}

// --- channels -------------------------------------------------------------

// Channel is a group channel.
type Channel struct {
	ID         int64  `json:"id"`
	Name       string `json:"name"`
	Secret     []byte `json:"-"`
	Hash       int    `json:"hash"`
	RadioIndex *int   `json:"radio_index"`
	Muted      bool   `json:"muted"`
	FloodScope string `json:"flood_scope"`
	CreatedAt  int64  `json:"created_at"`
}

func (s *Store) scanChannel(row interface{ Scan(...any) error }) (*Channel, error) {
	var c Channel
	var idx sql.NullInt64
	var sealed []byte
	err := row.Scan(&c.ID, &c.Name, &sealed, &c.Hash, &idx, &c.Muted, &c.FloodScope, &c.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if c.Secret, err = s.Box.Open(sealed); err != nil {
		return nil, fmt.Errorf("channel %d secret: %w", c.ID, err)
	}
	if idx.Valid {
		v := int(idx.Int64)
		c.RadioIndex = &v
	}
	return &c, nil
}

const channelCols = `id, name, secret, hash, radio_index, muted, flood_scope, created_at`

// ListChannels returns all channels.
func (s *Store) ListChannels(ctx context.Context) ([]Channel, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+channelCols+` FROM channels ORDER BY radio_index IS NULL, radio_index, name`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Channel{}
	for rows.Next() {
		c, err := s.scanChannel(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *c)
	}
	return out, rows.Err()
}

// ChannelByID loads one channel.
func (s *Store) ChannelByID(ctx context.Context, id int64) (*Channel, error) {
	return s.scanChannel(s.DB.QueryRowContext(ctx, `SELECT `+channelCols+` FROM channels WHERE id = ?`, id))
}

// ChannelByRadioIndex loads the channel loaded in a radio slot.
func (s *Store) ChannelByRadioIndex(ctx context.Context, idx int) (*Channel, error) {
	return s.scanChannel(s.DB.QueryRowContext(ctx, `SELECT `+channelCols+` FROM channels WHERE radio_index = ?`, idx))
}

// UpsertChannel stores a channel by secret, returning it. Secrets are
// unique; the encrypted column cannot be compared, so lookup decrypts.
func (s *Store) UpsertChannel(ctx context.Context, name string, secret []byte, hash int, radioIndex *int) (*Channel, error) {
	all, err := s.ListChannels(ctx)
	if err != nil {
		return nil, err
	}
	for _, c := range all {
		if string(c.Secret) == string(secret) {
			if radioIndex != nil {
				if _, err := s.DB.ExecContext(ctx, `UPDATE channels SET radio_index = NULL WHERE radio_index = ? AND id != ?`, *radioIndex, c.ID); err != nil {
					return nil, err
				}
			}
			if _, err := s.DB.ExecContext(ctx, `UPDATE channels SET name = CASE WHEN ? != '' THEN ? ELSE name END, radio_index = COALESCE(?, radio_index) WHERE id = ?`, name, name, nullInt(radioIndex), c.ID); err != nil {
				return nil, err
			}
			return s.ChannelByID(ctx, c.ID)
		}
	}
	if radioIndex != nil {
		if _, err := s.DB.ExecContext(ctx, `UPDATE channels SET radio_index = NULL WHERE radio_index = ?`, *radioIndex); err != nil {
			return nil, err
		}
	}
	res, err := s.DB.ExecContext(ctx, `INSERT INTO channels(name, secret, hash, radio_index, created_at) VALUES (?,?,?,?,?)`,
		name, s.Box.Seal(secret), hash, nullInt(radioIndex), now().Unix())
	if err != nil {
		return nil, err
	}
	id, _ := res.LastInsertId()
	return s.ChannelByID(ctx, id)
}

// SetChannelRadioIndex sets or clears a channel's radio slot.
func (s *Store) SetChannelRadioIndex(ctx context.Context, id int64, idx *int) error {
	if idx != nil {
		if _, err := s.DB.ExecContext(ctx, `UPDATE channels SET radio_index = NULL WHERE radio_index = ?`, *idx); err != nil {
			return err
		}
	}
	_, err := s.DB.ExecContext(ctx, `UPDATE channels SET radio_index = ? WHERE id = ?`, nullInt(idx), id)
	return err
}

// ClearChannelSlotsFrom clears radio_index for slots >= n (radio has fewer).
func (s *Store) ClearChannelSlotsFrom(ctx context.Context, n int) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE channels SET radio_index = NULL WHERE radio_index >= ?`, n)
	return err
}

// UpdateChannelMeta sets muted/flood scope.
func (s *Store) UpdateChannelMeta(ctx context.Context, id int64, muted *bool, scope *string) error {
	if muted != nil {
		if _, err := s.DB.ExecContext(ctx, `UPDATE channels SET muted = ? WHERE id = ?`, *muted, id); err != nil {
			return err
		}
	}
	if scope != nil {
		if _, err := s.DB.ExecContext(ctx, `UPDATE channels SET flood_scope = ? WHERE id = ?`, *scope, id); err != nil {
			return err
		}
	}
	return nil
}

// DeleteChannel deletes a channel.
func (s *Store) DeleteChannel(ctx context.Context, id int64) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM channels WHERE id = ?`, id)
	return err
}

// --- messages -------------------------------------------------------------

// Message is a DM or channel message.
type Message struct {
	ID              int64    `json:"id"`
	Kind            string   `json:"kind"`
	Conversation    string   `json:"conversation"`
	Direction       string   `json:"direction"`
	SenderKey       string   `json:"sender_key"`
	SenderName      string   `json:"sender_name"`
	Text            string   `json:"text"`
	TxtType         int      `json:"txt_type"`
	SenderTimestamp int64    `json:"sender_timestamp"`
	ReceivedAt      int64    `json:"received_at"`
	SNR             *float64 `json:"snr"`
	RSSI            *int     `json:"rssi"`
	PathLen         *int     `json:"path_len"`
	Path            string   `json:"path"`
	Status          string   `json:"status"`
	AckCRC          *int64   `json:"-"`
	Attempt         int      `json:"attempt"`
	SentByUserID    *int64   `json:"sent_by_user_id"`
	HeardCount      int      `json:"heard_count"`
	// Paths lists every copy and its relays; filled in for API responses.
	Paths []MessagePath `json:"paths,omitempty"`
}

const messageCols = `id, kind, conversation, direction, sender_key, sender_name, text, txt_type, sender_timestamp, received_at, snr, rssi, path_len, path, status, ack_crc, attempt, sent_by_user_id, heard_count`

func scanMessage(row interface{ Scan(...any) error }) (*Message, error) {
	var m Message
	var snr sql.NullFloat64
	var rssi, pl, ack, uid sql.NullInt64
	err := row.Scan(&m.ID, &m.Kind, &m.Conversation, &m.Direction, &m.SenderKey, &m.SenderName, &m.Text, &m.TxtType, &m.SenderTimestamp,
		&m.ReceivedAt, &snr, &rssi, &pl, &m.Path, &m.Status, &ack, &m.Attempt, &uid, &m.HeardCount)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if snr.Valid {
		m.SNR = &snr.Float64
	}
	if rssi.Valid {
		v := int(rssi.Int64)
		m.RSSI = &v
	}
	if pl.Valid {
		v := int(pl.Int64)
		m.PathLen = &v
	}
	if ack.Valid {
		m.AckCRC = &ack.Int64
	}
	if uid.Valid {
		m.SentByUserID = &uid.Int64
	}
	return &m, nil
}

// InsertMessage stores a message; if dedupe_key already exists the existing
// row's heard_count is incremented and (existing, false) returned.
func (s *Store) InsertMessage(ctx context.Context, m *Message, dedupe string) (*Message, bool, error) {
	if m.ReceivedAt == 0 {
		m.ReceivedAt = now().UnixMilli()
	}
	var ack any
	if m.AckCRC != nil {
		ack = *m.AckCRC
	}
	var uid any
	if m.SentByUserID != nil {
		uid = *m.SentByUserID
	}
	res, err := s.DB.ExecContext(ctx, `INSERT INTO messages(kind, conversation, direction, sender_key, sender_name, text, txt_type, sender_timestamp, received_at, snr, rssi, path_len, path, status, ack_crc, attempt, sent_by_user_id, dedupe_key)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(dedupe_key) DO UPDATE SET heard_count = heard_count + 1`,
		m.Kind, m.Conversation, m.Direction, m.SenderKey, m.SenderName, m.Text, m.TxtType, m.SenderTimestamp, m.ReceivedAt,
		nullFloat(m.SNR), nullInt(m.RSSI), nullInt(m.PathLen), m.Path, m.Status, ack, m.Attempt, uid, dedupe)
	if err != nil {
		return nil, false, err
	}
	n, _ := res.RowsAffected()
	var id int64
	if err := s.DB.QueryRowContext(ctx, `SELECT id, heard_count FROM messages WHERE dedupe_key = ?`, dedupe).Scan(&id, new(int)); err != nil {
		return nil, false, err
	}
	stored, err := s.MessageByID(ctx, id)
	if err != nil {
		return nil, false, err
	}
	return stored, n == 1 && stored.HeardCount == 1, nil
}

// MessageByID loads a message.
func (s *Store) MessageByID(ctx context.Context, id int64) (*Message, error) {
	return scanMessage(s.DB.QueryRowContext(ctx, `SELECT `+messageCols+` FROM messages WHERE id = ?`, id))
}

// UpdateMessageStatus changes delivery status and ack/attempt bookkeeping.
func (s *Store) UpdateMessageStatus(ctx context.Context, id int64, status string, ack *uint32, attempt int) error {
	var a any
	if ack != nil {
		a = int64(*ack)
	}
	_, err := s.DB.ExecContext(ctx, `UPDATE messages SET status = ?, ack_crc = COALESCE(?, ack_crc), attempt = ? WHERE id = ?`, status, a, attempt, id)
	return err
}

// MessageFilter selects messages.
type MessageFilter struct {
	Kind         string
	Conversation string
	BeforeID     int64
	AfterID      int64
	Query        string
	Limit        int
}

// ListMessages returns messages newest-first (or oldest-first when AfterID
// is set).
func (s *Store) ListMessages(ctx context.Context, f MessageFilter) ([]Message, error) {
	q := `SELECT ` + messageCols + ` FROM messages WHERE 1=1`
	args := []any{}
	if f.Kind != "" {
		q += ` AND kind = ?`
		args = append(args, f.Kind)
	}
	if f.Conversation != "" {
		q += ` AND conversation = ?`
		args = append(args, f.Conversation)
	}
	if f.BeforeID > 0 {
		q += ` AND id < ?`
		args = append(args, f.BeforeID)
	}
	if f.AfterID > 0 {
		q += ` AND id > ?`
		args = append(args, f.AfterID)
	}
	if f.Query != "" {
		q += ` AND (text LIKE ? ESCAPE '\' OR sender_name LIKE ? ESCAPE '\')`
		like := "%" + likeLiteral(f.Query) + "%"
		args = append(args, like, like)
	}
	order := "DESC"
	if f.AfterID > 0 {
		order = "ASC"
	}
	if f.Limit <= 0 || f.Limit > 500 {
		f.Limit = 100
	}
	q += ` ORDER BY id ` + order + fmt.Sprintf(` LIMIT %d`, f.Limit)
	rows, err := s.DB.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Message{}
	for rows.Next() {
		m, err := scanMessage(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *m)
	}
	return out, rows.Err()
}

// Conversation summarises one DM or channel thread.
type Conversation struct {
	Kind         string `json:"kind"`
	Conversation string `json:"conversation"`
	LastID       int64  `json:"last_id"`
	LastAt       int64  `json:"last_at"`
	LastText     string `json:"last_text"`
	LastSender   string `json:"last_sender"`
	Count        int    `json:"count"`
	Unread       int    `json:"unread"`
}

// Conversations lists threads with unread counts for a user.
func (s *Store) Conversations(ctx context.Context, userID int64) ([]Conversation, error) {
	rows, err := s.DB.QueryContext(ctx, `
		SELECT m.kind, m.conversation, MAX(m.id), MAX(m.received_at), COUNT(*),
			SUM(CASE WHEN m.direction = 'in' AND m.id > COALESCE(r.last_read_id, 0) THEN 1 ELSE 0 END)
		FROM messages m
		LEFT JOIN read_state r ON r.user_id = ? AND r.conversation = (CASE m.kind WHEN 'dm' THEN 'dm:' ELSE 'ch:' END) || m.conversation
		WHERE m.txt_type != 1
		GROUP BY m.kind, m.conversation ORDER BY MAX(m.id) DESC`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Conversation{}
	for rows.Next() {
		var c Conversation
		if err := rows.Scan(&c.Kind, &c.Conversation, &c.LastID, &c.LastAt, &c.Count, &c.Unread); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i := range out {
		_ = s.DB.QueryRowContext(ctx, `SELECT text, sender_name FROM messages WHERE id = ?`, out[i].LastID).Scan(&out[i].LastText, &out[i].LastSender)
	}
	return out, nil
}

// MarkRead records the last read message for a user and conversation key
// ("dm:<key>" / "ch:<id>").
func (s *Store) MarkRead(ctx context.Context, userID int64, conv string, lastID int64) error {
	_, err := s.DB.ExecContext(ctx, `INSERT INTO read_state(user_id, conversation, last_read_id) VALUES (?,?,?)
		ON CONFLICT(user_id, conversation) DO UPDATE SET last_read_id = MAX(read_state.last_read_id, excluded.last_read_id)`, userID, conv, lastID)
	return err
}

// MarkAllRead marks every conversation read for a user.
func (s *Store) MarkAllRead(ctx context.Context, userID int64) error {
	_, err := s.DB.ExecContext(ctx, `INSERT INTO read_state(user_id, conversation, last_read_id)
		SELECT ?, (CASE kind WHEN 'dm' THEN 'dm:' ELSE 'ch:' END) || conversation, MAX(id) FROM messages GROUP BY kind, conversation
		ON CONFLICT(user_id, conversation) DO UPDATE SET last_read_id = excluded.last_read_id`, userID)
	return err
}

// --- packets --------------------------------------------------------------

// Packet is a captured raw packet.
type Packet struct {
	ID          int64    `json:"id"`
	ReceivedAt  int64    `json:"received_at"`
	SNR         *float64 `json:"snr"`
	RSSI        *int     `json:"rssi"`
	Raw         []byte   `json:"-"`
	RawHex      string   `json:"raw"`
	Hash        string   `json:"hash"`
	RouteType   int      `json:"route_type"`
	PayloadType int      `json:"payload_type"`
	PathLen     int      `json:"path_len"`
	Path        string   `json:"path"`
	SrcHash     string   `json:"src_hash"`
	DstHash     string   `json:"dst_hash"`
	Decrypted   bool     `json:"decrypted"`
	Summary     string   `json:"summary"`
	MessageID   *int64   `json:"message_id"`
	Duplicate   bool     `json:"duplicate"`
	// Resolved and Origin are filled in for API responses.
	Resolved []PathHop `json:"resolved,omitempty"`
	Origin   string    `json:"origin,omitempty"`
}

// InsertPacket stores a packet observation (every reception is kept: the
// same hash heard via different paths is the raw material for topology).
func (s *Store) InsertPacket(ctx context.Context, p *Packet) (int64, bool, error) {
	var n int
	if err := s.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM packets WHERE hash = ? AND received_at > ?`, p.Hash, now().Add(-10*time.Minute).UnixMilli()).Scan(&n); err != nil {
		return 0, false, err
	}
	res, err := s.DB.ExecContext(ctx, `INSERT INTO packets(received_at, snr, rssi, raw, hash, route_type, payload_type, path_len, path, src_hash, dst_hash, decrypted, summary, message_id)
		VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, p.ReceivedAt, nullFloat(p.SNR), nullInt(p.RSSI), p.Raw, p.Hash, p.RouteType, p.PayloadType, p.PathLen, p.Path,
		p.SrcHash, p.DstHash, p.Decrypted, p.Summary, p.MessageID)
	if err != nil {
		return 0, false, err
	}
	id, _ := res.LastInsertId()
	return id, n > 0, nil
}

// SetPacketDecoded marks a packet decrypted with a summary and message.
func (s *Store) SetPacketDecoded(ctx context.Context, id int64, summary string, msgID *int64) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE packets SET decrypted = 1, summary = ?, message_id = COALESCE(?, message_id) WHERE id = ?`, summary, msgID, id)
	return err
}

// PacketFilter selects packets.
type PacketFilter struct {
	BeforeID    int64
	Types       []int
	Hash        string
	Undecrypted bool
	Limit       int
	SinceMS     int64
}

const packetCols = `id, received_at, snr, rssi, raw, hash, route_type, payload_type, path_len, path, src_hash, dst_hash, decrypted, summary, message_id`

func scanPacket(row interface{ Scan(...any) error }) (*Packet, error) {
	var p Packet
	var snr sql.NullFloat64
	var rssi, mid sql.NullInt64
	err := row.Scan(&p.ID, &p.ReceivedAt, &snr, &rssi, &p.Raw, &p.Hash, &p.RouteType, &p.PayloadType, &p.PathLen, &p.Path, &p.SrcHash, &p.DstHash, &p.Decrypted, &p.Summary, &mid)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if snr.Valid {
		p.SNR = &snr.Float64
	}
	if rssi.Valid {
		v := int(rssi.Int64)
		p.RSSI = &v
	}
	if mid.Valid {
		p.MessageID = &mid.Int64
	}
	p.RawHex = hex.EncodeToString(p.Raw)
	return &p, nil
}

// ListPackets returns packets newest first.
func (s *Store) ListPackets(ctx context.Context, f PacketFilter) ([]Packet, error) {
	q := `SELECT ` + packetCols + ` FROM packets WHERE 1=1`
	args := []any{}
	if f.BeforeID > 0 {
		q += ` AND id < ?`
		args = append(args, f.BeforeID)
	}
	if len(f.Types) > 0 {
		ph := strings.TrimSuffix(strings.Repeat("?,", len(f.Types)), ",")
		q += ` AND payload_type IN (` + ph + `)`
		for _, t := range f.Types {
			args = append(args, t)
		}
	}
	if f.Hash != "" {
		q += ` AND hash = ?`
		args = append(args, strings.ToUpper(f.Hash))
	}
	if f.Undecrypted {
		q += ` AND decrypted = 0`
	}
	if f.SinceMS > 0 {
		q += ` AND received_at >= ?`
		args = append(args, f.SinceMS)
	}
	if f.Limit <= 0 || f.Limit > 1000 {
		f.Limit = 200
	}
	q += fmt.Sprintf(` ORDER BY id DESC LIMIT %d`, f.Limit)
	rows, err := s.DB.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Packet{}
	for rows.Next() {
		p, err := scanPacket(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *p)
	}
	return out, rows.Err()
}

// PacketByID loads one packet.
func (s *Store) PacketByID(ctx context.Context, id int64) (*Packet, error) {
	return scanPacket(s.DB.QueryRowContext(ctx, `SELECT `+packetCols+` FROM packets WHERE id = ?`, id))
}

// PurgePackets deletes packets older than the cutoff.
func (s *Store) PurgePackets(ctx context.Context, before time.Time) (int64, error) {
	res, err := s.DB.ExecContext(ctx, `DELETE FROM packets WHERE received_at < ?`, before.UnixMilli())
	if err != nil {
		return 0, err
	}
	return res.RowsAffected()
}

// --- adverts, telemetry, samples, traces, neighbours ------------------------

// AdvertObservation is one advert reception with its path.
type AdvertObservation struct {
	ID        int64    `json:"id"`
	PublicKey string   `json:"public_key"`
	HeardAt   int64    `json:"heard_at"`
	AdvertTS  int64    `json:"advert_ts"`
	RouteType int      `json:"route_type"`
	PathLen   int      `json:"path_len"`
	Path      string   `json:"path"` // comma-separated hop hex
	HashSize  int      `json:"hash_size"`
	SNR       *float64 `json:"snr"`
	RSSI      *int     `json:"rssi"`
}

// InsertAdvertObservation records an advert reception.
func (s *Store) InsertAdvertObservation(ctx context.Context, a AdvertObservation, lat, lon *float64) error {
	_, err := s.DB.ExecContext(ctx, `INSERT INTO advert_observations(public_key, heard_at, advert_ts, route_type, path_len, path, hash_size, snr, rssi, lat, lon) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
		strings.ToLower(a.PublicKey), a.HeardAt, a.AdvertTS, a.RouteType, a.PathLen, a.Path, a.HashSize, nullFloat(a.SNR), nullInt(a.RSSI), nullFloat(lat), nullFloat(lon))
	return err
}

// AdvertObservations returns observations since a time, optionally for one key.
func (s *Store) AdvertObservations(ctx context.Context, sinceMS int64, key string, limit int) ([]AdvertObservation, error) {
	q := `SELECT id, public_key, heard_at, advert_ts, route_type, path_len, path, hash_size, snr, rssi FROM advert_observations WHERE heard_at >= ?`
	args := []any{sinceMS}
	if key != "" {
		q += ` AND public_key = ?`
		args = append(args, strings.ToLower(key))
	}
	if limit <= 0 || limit > 20000 {
		limit = 5000
	}
	q += fmt.Sprintf(` ORDER BY heard_at DESC LIMIT %d`, limit)
	rows, err := s.DB.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []AdvertObservation{}
	for rows.Next() {
		var a AdvertObservation
		var snr sql.NullFloat64
		var rssi sql.NullInt64
		if err := rows.Scan(&a.ID, &a.PublicKey, &a.HeardAt, &a.AdvertTS, &a.RouteType, &a.PathLen, &a.Path, &a.HashSize, &snr, &rssi); err != nil {
			return nil, err
		}
		if snr.Valid {
			a.SNR = &snr.Float64
		}
		if rssi.Valid {
			v := int(rssi.Int64)
			a.RSSI = &v
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// TelemetryPoint is a stored telemetry/status sample.
type TelemetryPoint struct {
	ID        int64           `json:"id"`
	PublicKey string          `json:"public_key"`
	TS        int64           `json:"ts"`
	Kind      string          `json:"kind"`
	Data      json.RawMessage `json:"data"`
}

// InsertTelemetry stores a sample.
func (s *Store) InsertTelemetry(ctx context.Context, key, kind string, data any) error {
	b, err := json.Marshal(data)
	if err != nil {
		return err
	}
	_, err = s.DB.ExecContext(ctx, `INSERT INTO telemetry(public_key, ts, kind, data) VALUES (?,?,?,?)`, strings.ToLower(key), now().UnixMilli(), kind, string(b))
	return err
}

// TelemetryHistory returns samples for a key and kind since a time.
func (s *Store) TelemetryHistory(ctx context.Context, key, kind string, sinceMS int64, limit int) ([]TelemetryPoint, error) {
	if limit <= 0 || limit > 20000 {
		limit = 1000
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT id, public_key, ts, kind, data FROM telemetry WHERE public_key = ? AND kind = ? AND ts >= ? ORDER BY ts DESC LIMIT ?`,
		strings.ToLower(key), kind, sinceMS, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []TelemetryPoint{}
	for rows.Next() {
		var t TelemetryPoint
		var d string
		if err := rows.Scan(&t.ID, &t.PublicKey, &t.TS, &t.Kind, &d); err != nil {
			return nil, err
		}
		t.Data = json.RawMessage(d)
		out = append(out, t)
	}
	return out, rows.Err()
}

// RadioSample is a periodic local radio measurement.
type RadioSample struct {
	TS         int64           `json:"ts"`
	NoiseFloor *int            `json:"noise_floor"`
	LastRSSI   *int            `json:"last_rssi"`
	LastSNR    *float64        `json:"last_snr"`
	TxAirSecs  *int64          `json:"tx_air_secs"`
	RxAirSecs  *int64          `json:"rx_air_secs"`
	BatteryMV  *int            `json:"battery_mv"`
	Data       json.RawMessage `json:"data"`
}

// InsertRadioSample stores a sample.
func (s *Store) InsertRadioSample(ctx context.Context, r RadioSample) error {
	if len(r.Data) == 0 {
		r.Data = json.RawMessage("{}")
	}
	var tx, rx any
	if r.TxAirSecs != nil {
		tx = *r.TxAirSecs
	}
	if r.RxAirSecs != nil {
		rx = *r.RxAirSecs
	}
	_, err := s.DB.ExecContext(ctx, `INSERT OR REPLACE INTO radio_samples(ts, noise_floor, last_rssi, last_snr, tx_air_secs, rx_air_secs, battery_mv, data) VALUES (?,?,?,?,?,?,?,?)`,
		r.TS, nullInt(r.NoiseFloor), nullInt(r.LastRSSI), nullFloat(r.LastSNR), tx, rx, nullInt(r.BatteryMV), string(r.Data))
	return err
}

// RadioSamples returns samples since a time, oldest first.
func (s *Store) RadioSamples(ctx context.Context, sinceMS int64) ([]RadioSample, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT ts, noise_floor, last_rssi, last_snr, tx_air_secs, rx_air_secs, battery_mv, data FROM radio_samples WHERE ts >= ? ORDER BY ts`, sinceMS)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []RadioSample{}
	for rows.Next() {
		var r RadioSample
		var nf, rssi, tx, rx, bat sql.NullInt64
		var snr sql.NullFloat64
		var d string
		if err := rows.Scan(&r.TS, &nf, &rssi, &snr, &tx, &rx, &bat, &d); err != nil {
			return nil, err
		}
		if nf.Valid {
			v := int(nf.Int64)
			r.NoiseFloor = &v
		}
		if rssi.Valid {
			v := int(rssi.Int64)
			r.LastRSSI = &v
		}
		if snr.Valid {
			r.LastSNR = &snr.Float64
		}
		if tx.Valid {
			r.TxAirSecs = &tx.Int64
		}
		if rx.Valid {
			r.RxAirSecs = &rx.Int64
		}
		if bat.Valid {
			v := int(bat.Int64)
			r.BatteryMV = &v
		}
		r.Data = json.RawMessage(d)
		out = append(out, r)
	}
	return out, rows.Err()
}

// TraceRecord is a stored trace attempt.
type TraceRecord struct {
	ID         int64     `json:"id"`
	TS         int64     `json:"ts"`
	UserID     *int64    `json:"user_id"`
	RunID      *int64    `json:"run_id"`
	HashSize   int       `json:"hash_size"`
	Path       []string  `json:"path"`
	OK         bool      `json:"ok"`
	SNRs       []float64 `json:"snrs"`
	DurationMS *int64    `json:"duration_ms"`
	Error      string    `json:"error"`
	// Target is the key or hash prefix of the node the trace was aimed at;
	// "" when not known (traces stored before routes were recorded).
	Target string `json:"target"`
	// Route is RouteDirect, RouteRemote or RouteUnknown. Via lists the relays
	// before the target, in order, as hashes of HashSize bytes.
	Route string   `json:"route"`
	Via   []string `json:"via"`
	// SF is the radio's spreading factor when the trace was recorded; nil for
	// rows written before it was stored.
	SF *int `json:"sf"`
}

// How a trace reached its target.
const (
	RouteDirect  = "direct"  // no relay between the companion and the target
	RouteRemote  = "remote"  // through the relays in Via
	RouteUnknown = "unknown" // not recorded
)

const traceCols = `id, ts, user_id, run_id, hash_size, path, ok, snrs, duration_ms, error, target, route, via, sf`

// InsertTrace stores a trace attempt.
func (s *Store) InsertTrace(ctx context.Context, t *TraceRecord) (int64, error) {
	snrs, _ := json.Marshal(t.SNRs)
	if t.SNRs == nil {
		snrs = []byte("[]")
	}
	route := t.Route
	switch route {
	case RouteDirect, RouteRemote:
	default:
		route = RouteUnknown
	}
	res, err := s.DB.ExecContext(ctx, `INSERT INTO traces(ts, user_id, run_id, hash_size, path, ok, snrs, duration_ms, error, target, route, via, sf) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
		now().UnixMilli(), t.UserID, t.RunID, t.HashSize, strings.Join(t.Path, ","), t.OK, string(snrs), t.DurationMS, t.Error,
		strings.ToLower(t.Target), route, strings.Join(t.Via, ","), nullInt(t.SF))
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

// ListTraces returns recent traces.
func (s *Store) ListTraces(ctx context.Context, limit int, runID int64) ([]TraceRecord, error) {
	if limit <= 0 || limit > 1000 {
		limit = 100
	}
	q := `SELECT ` + traceCols + ` FROM traces`
	args := []any{}
	if runID > 0 {
		q += ` WHERE run_id = ?`
		args = append(args, runID)
	}
	q += fmt.Sprintf(` ORDER BY id DESC LIMIT %d`, limit)
	rows, err := s.DB.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []TraceRecord{}
	for rows.Next() {
		var t TraceRecord
		var path, snrs, via string
		var uid, rid, dur, sf sql.NullInt64
		if err := rows.Scan(&t.ID, &t.TS, &uid, &rid, &t.HashSize, &path, &t.OK, &snrs, &dur, &t.Error, &t.Target, &t.Route, &via, &sf); err != nil {
			return nil, err
		}
		if path != "" {
			t.Path = strings.Split(path, ",")
		}
		t.Via = []string{}
		if via != "" {
			t.Via = strings.Split(via, ",")
		}
		_ = json.Unmarshal([]byte(snrs), &t.SNRs)
		if uid.Valid {
			t.UserID = &uid.Int64
		}
		if rid.Valid {
			t.RunID = &rid.Int64
		}
		if dur.Valid {
			t.DurationMS = &dur.Int64
		}
		if sf.Valid {
			v := int(sf.Int64)
			t.SF = &v
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// Neighbor is one entry of a repeater's neighbour table.
type Neighbor struct {
	RepeaterKey  string   `json:"repeater_key"`
	Neighbor     string   `json:"neighbor"`
	SNR          *float64 `json:"snr"`
	HeardSecsAgo *int64   `json:"heard_secs_ago"`
	TS           int64    `json:"ts"`
	// SF is the radio's spreading factor when the snapshot was stored; nil for
	// rows written before it was recorded.
	SF *int `json:"sf"`
}

// ReplaceNeighbors stores a fresh neighbour snapshot for a repeater.
func (s *Store) ReplaceNeighbors(ctx context.Context, repeater string, ns []Neighbor) error {
	ts := now().UnixMilli()
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	for _, n := range ns {
		var ago any
		if n.HeardSecsAgo != nil {
			ago = *n.HeardSecsAgo
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO neighbors(repeater_key, neighbor, snr, heard_secs_ago, ts, sf) VALUES (?,?,?,?,?,?)`,
			strings.ToLower(repeater), strings.ToLower(n.Neighbor), nullFloat(n.SNR), ago, ts, nullInt(n.SF)); err != nil {
			return err
		}
	}
	return tx.Commit()
}

// LatestNeighbors returns, per repeater, its most recent neighbour snapshot.
func (s *Store) LatestNeighbors(ctx context.Context, repeater string) ([]Neighbor, error) {
	q := `SELECT n.repeater_key, n.neighbor, n.snr, n.heard_secs_ago, n.ts, n.sf FROM neighbors n
		JOIN (SELECT repeater_key, MAX(ts) AS ts FROM neighbors GROUP BY repeater_key) l ON l.repeater_key = n.repeater_key AND l.ts = n.ts`
	args := []any{}
	if repeater != "" {
		q += ` WHERE n.repeater_key = ?`
		args = append(args, strings.ToLower(repeater))
	}
	rows, err := s.DB.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Neighbor{}
	for rows.Next() {
		var n Neighbor
		var snr sql.NullFloat64
		var ago, sf sql.NullInt64
		if err := rows.Scan(&n.RepeaterKey, &n.Neighbor, &snr, &ago, &n.TS, &sf); err != nil {
			return nil, err
		}
		if sf.Valid {
			v := int(sf.Int64)
			n.SF = &v
		}
		if snr.Valid {
			n.SNR = &snr.Float64
		}
		if ago.Valid {
			n.HeardSecsAgo = &ago.Int64
		}
		out = append(out, n)
	}
	return out, rows.Err()
}

// Purge removes time-series rows older than cutoff.
func (s *Store) Purge(ctx context.Context, before time.Time) error {
	ms := before.UnixMilli()
	for _, q := range []string{
		`DELETE FROM packets WHERE received_at < ?`,
		`DELETE FROM advert_observations WHERE heard_at < ?`,
		`DELETE FROM telemetry WHERE ts < ?`,
		`DELETE FROM radio_samples WHERE ts < ?`,
		`DELETE FROM neighbors WHERE ts < ?`,
		`DELETE FROM traces WHERE ts < ?`,
		`DELETE FROM node_requests WHERE at < ?`,
	} {
		if _, err := s.DB.ExecContext(ctx, q, ms); err != nil {
			return err
		}
	}
	return nil
}

// PurgeMesh applies the optional retention limits to messages and contacts. A
// zero time keeps everything of that kind.
func (s *Store) PurgeMesh(ctx context.Context, messagesBefore, contactsBefore time.Time) error {
	if !messagesBefore.IsZero() {
		for _, q := range []string{
			`DELETE FROM messages WHERE received_at < ?1`,
			// SQLite reuses the highest ids once their rows are gone, so
			// nothing may keep pointing past the newest remaining message.
			`UPDATE read_state SET last_read_id = (SELECT COALESCE(MAX(id), 0) FROM messages)
				WHERE ?1 > 0 AND last_read_id > (SELECT COALESCE(MAX(id), 0) FROM messages)`,
			`UPDATE packets SET message_id = NULL WHERE ?1 > 0 AND message_id IS NOT NULL AND message_id NOT IN (SELECT id FROM messages)`,
		} {
			if _, err := s.DB.ExecContext(ctx, q, messagesBefore.UnixMilli()); err != nil {
				return err
			}
		}
	}
	if contactsBefore.IsZero() {
		return nil
	}
	// Only contacts nobody has done anything with.
	_, err := s.DB.ExecContext(ctx, `DELETE FROM contacts WHERE MAX(last_seen, first_seen) < ?
		AND on_radio = 0 AND favorite = 0 AND blocked = 0 AND notes = '' AND admin_secret IS NULL
		AND public_key NOT IN (SELECT conversation FROM messages WHERE kind = 'dm')`, contactsBefore.Unix())
	return err
}

// DBSizeBytes returns the database file size via page count.
func (s *Store) DBSizeBytes(ctx context.Context) int64 {
	var pages, size int64
	_ = s.DB.QueryRowContext(ctx, `PRAGMA page_count`).Scan(&pages)
	_ = s.DB.QueryRowContext(ctx, `PRAGMA page_size`).Scan(&size)
	return pages * size
}

// CountContactsSeen counts contacts by type whose last_seen is at or after
// since (Unix seconds).
func (s *Store) CountContactsSeen(ctx context.Context, since int64) (map[int]int, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT type, COUNT(*) FROM contacts WHERE last_seen >= ? GROUP BY type`, since)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[int]int{}
	for rows.Next() {
		var t, n int
		if err := rows.Scan(&t, &n); err != nil {
			return nil, err
		}
		out[t] = n
	}
	return out, rows.Err()
}

// NeighborHistory returns every neighbour row a repeater reported since
// sinceMS, oldest first.
func (s *Store) NeighborHistory(ctx context.Context, repeater string, sinceMS int64) ([]Neighbor, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT repeater_key, neighbor, snr, heard_secs_ago, ts, sf FROM neighbors
		WHERE repeater_key = ? AND ts >= ? ORDER BY ts, id LIMIT 20000`, strings.ToLower(repeater), sinceMS)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Neighbor{}
	for rows.Next() {
		var n Neighbor
		var snr sql.NullFloat64
		var ago, sf sql.NullInt64
		if err := rows.Scan(&n.RepeaterKey, &n.Neighbor, &snr, &ago, &n.TS, &sf); err != nil {
			return nil, err
		}
		if sf.Valid {
			v := int(sf.Int64)
			n.SF = &v
		}
		if snr.Valid {
			n.SNR = &snr.Float64
		}
		if ago.Valid {
			n.HeardSecsAgo = &ago.Int64
		}
		out = append(out, n)
	}
	return out, rows.Err()
}

// TracesSince returns trace attempts since sinceMS, oldest first, at most limit.
func (s *Store) TracesSince(ctx context.Context, sinceMS int64, limit int) ([]TraceRecord, error) {
	if limit <= 0 || limit > 20000 {
		limit = 20000
	}
	rows, err := s.DB.QueryContext(ctx, `SELECT `+traceCols+` FROM traces
		WHERE ts >= ? ORDER BY ts, id LIMIT ?`, sinceMS, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []TraceRecord{}
	for rows.Next() {
		var t TraceRecord
		var path, snrs, via string
		var uid, rid, dur, sf sql.NullInt64
		if err := rows.Scan(&t.ID, &t.TS, &uid, &rid, &t.HashSize, &path, &t.OK, &snrs, &dur, &t.Error, &t.Target, &t.Route, &via, &sf); err != nil {
			return nil, err
		}
		if path != "" {
			t.Path = strings.Split(path, ",")
		}
		t.Via = []string{}
		if via != "" {
			t.Via = strings.Split(via, ",")
		}
		_ = json.Unmarshal([]byte(snrs), &t.SNRs)
		if uid.Valid {
			t.UserID = &uid.Int64
		}
		if rid.Valid {
			t.RunID = &rid.Int64
		}
		if dur.Valid {
			t.DurationMS = &dur.Int64
		}
		if sf.Valid {
			v := int(sf.Int64)
			t.SF = &v
		}
		out = append(out, t)
	}
	return out, rows.Err()
}

// Kinds of request and reply. A request of a kind that was answered is a reply
// of that kind. status, telemetry and neighbours are also inferred from the
// stored answers (the telemetry and neighbors tables), so replies stored before
// requests were recorded still count.
const (
	ReplyStatus     = "status"     // a repeater status request
	ReplyTelemetry  = "telemetry"  // a telemetry (LPP) request
	ReplyNeighbours = "neighbours" // a neighbour-table request
	ReplyLogin      = "login"      // a login (success or refusal both answer)
	ReplyCLI        = "cli"        // a remote CLI command
	ReplyTrace      = "trace"      // a trace aimed at the node
	ReplyOwner      = "owner"      // an owner-info request
	ReplyACL        = "acl"        // an access-list request
	ReplyPath       = "path"       // a path discovery
)

// ReplyKinds lists every kind, in the order a tie between two replies at the
// same millisecond is resolved.
var ReplyKinds = []string{ReplyStatus, ReplyTelemetry, ReplyNeighbours, ReplyLogin, ReplyCLI, ReplyTrace, ReplyOwner, ReplyACL, ReplyPath}

// LastReplies returns, per node, the time (ms) of the latest answer to a
// request of each kind (ReplyKinds): answered rows of node_requests, and for
// status, telemetry and neighbours also the stored answers themselves. An empty
// key returns every node; otherwise only that one. Retention purges old rows,
// so an absent kind can mean "older than the retention window".
func (s *Store) LastReplies(ctx context.Context, key string) (map[string]map[string]int64, error) {
	out := map[string]map[string]int64{}
	add := func(k, kind string, ts int64) {
		if out[k] == nil {
			out[k] = map[string]int64{}
		}
		out[k][kind] = ts
	}
	key = strings.ToLower(key)
	where, args := "", []any(nil)
	if key != "" {
		where, args = " AND public_key = ?", []any{key}
	}
	if err := func() error {
		rows, err := s.DB.QueryContext(ctx, `SELECT public_key, kind, MAX(ts) FROM telemetry WHERE kind IN ('status','lpp')`+where+` GROUP BY public_key, kind`, args...)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var k, kind string
			var ts int64
			if err := rows.Scan(&k, &kind, &ts); err != nil {
				return err
			}
			if kind == "lpp" {
				kind = ReplyTelemetry
			}
			add(k, kind, ts)
		}
		return rows.Err()
	}(); err != nil {
		return nil, err
	}
	where = strings.Replace(where, "public_key", "repeater_key", 1)
	rows, err := s.DB.QueryContext(ctx, `SELECT repeater_key, MAX(ts) FROM neighbors WHERE 1=1`+where+` GROUP BY repeater_key`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var k string
		var ts int64
		if err := rows.Scan(&k, &ts); err != nil {
			return nil, err
		}
		add(k, ReplyNeighbours, ts)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	reqs, err := s.RequestSummaries(ctx, key)
	if err != nil {
		return nil, err
	}
	for k, r := range reqs {
		for kind, ts := range r.LastAnswered {
			if ts > out[k][kind] {
				add(k, kind, ts)
			}
		}
	}
	return out, nil
}

// LastAdvertHeard returns, per node, the time (ms) its latest advert was
// heard. An empty key returns every node.
func (s *Store) LastAdvertHeard(ctx context.Context, key string) (map[string]int64, error) {
	q, args := `SELECT public_key, MAX(heard_at) FROM advert_observations`, []any(nil)
	if key != "" {
		q, args = q+` WHERE public_key = ?`, []any{strings.ToLower(key)}
	}
	rows, err := s.DB.QueryContext(ctx, q+` GROUP BY public_key`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]int64{}
	for rows.Next() {
		var k string
		var ts int64
		if err := rows.Scan(&k, &ts); err != nil {
			return nil, err
		}
		out[k] = ts
	}
	return out, rows.Err()
}
