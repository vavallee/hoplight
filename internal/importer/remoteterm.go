// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

// Package importer migrates data from a Remote Terminal for MeshCore
// ("RemoteTerm") SQLite database into HopLight.
package importer

import (
	"context"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/url"
	"strings"

	_ "modernc.org/sqlite" // driver

	"github.com/vavallee/hoplight/internal/meshcore/packet"
	"github.com/vavallee/hoplight/internal/meshcore/protocol"
	"github.com/vavallee/hoplight/internal/store"
)

// Result counts imported rows.
type Result struct {
	Contacts      int `json:"contacts"`
	Channels      int `json:"channels"`
	Messages      int `json:"messages"`
	Duplicates    int `json:"duplicates"`
	AdvertPaths   int `json:"advert_paths"`
	SkippedNoChan int `json:"skipped_unknown_channel"`
}

// RemoteTerm imports contacts, channels, messages and advert paths. It is
// idempotent: messages are keyed by their RemoteTerm id, so re-running it
// imports only rows added since.
func RemoteTerm(ctx context.Context, path string, st *store.Store) (*Result, error) {
	src, err := sql.Open("sqlite", "file:"+url.PathEscape(path)+"?mode=ro&_pragma=busy_timeout(5000)")
	if err != nil {
		return nil, err
	}
	defer src.Close()
	if err := src.PingContext(ctx); err != nil {
		return nil, fmt.Errorf("open %s: %w", path, err)
	}
	var n int
	if err := src.QueryRowContext(ctx, `SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name IN ('contacts','channels','messages')`).Scan(&n); err != nil || n != 3 {
		return nil, fmt.Errorf("%s does not look like a RemoteTerm database", path)
	}
	res := &Result{}
	// One transaction, so that a failed import leaves nothing behind.
	err = st.Atomic(ctx, func() error {
		if err := importContacts(ctx, src, st, res); err != nil {
			return fmt.Errorf("contacts: %w", err)
		}
		chans, err := importChannels(ctx, src, st, res)
		if err != nil {
			return fmt.Errorf("channels: %w", err)
		}
		if err := importMessages(ctx, src, st, chans, res); err != nil {
			return fmt.Errorf("messages: %w", err)
		}
		if err := importAdvertPaths(ctx, src, st, res); err != nil {
			return fmt.Errorf("advert paths: %w", err)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return res, nil
}

func importContacts(ctx context.Context, src *sql.DB, st *store.Store, res *Result) error {
	blocked := map[string]bool{}
	var bk sql.NullString
	if err := src.QueryRowContext(ctx, `SELECT blocked_keys FROM app_settings WHERE id = 1`).Scan(&bk); err == nil && bk.Valid {
		var keys []string
		_ = json.Unmarshal([]byte(bk.String), &keys)
		for _, k := range keys {
			blocked[strings.ToLower(k)] = true
		}
	}
	rows, err := src.QueryContext(ctx, `SELECT public_key, COALESCE(name,''), COALESCE(type,0), COALESCE(flags,0), COALESCE(direct_path,''), direct_path_len, direct_path_hash_mode,
		COALESCE(last_advert,0), lat, lon, COALESCE(last_seen,0), COALESCE(first_seen,0), COALESCE(favorite,0) FROM contacts`)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var key, name, path string
		var typ, flags int
		var plen, pmode sql.NullInt64
		var lastAdvert, lastSeen, firstSeen int64
		var lat, lon sql.NullFloat64
		var fav bool
		if err := rows.Scan(&key, &name, &typ, &flags, &path, &plen, &pmode, &lastAdvert, &lat, &lon, &lastSeen, &firstSeen, &fav); err != nil {
			return err
		}
		key = strings.ToLower(key)
		if b, err := hex.DecodeString(key); err != nil || len(b) != 32 {
			continue // prefix-only placeholder rows
		}
		outLen := -1
		if plen.Valid && plen.Int64 >= 0 && plen.Int64 <= 63 {
			size := 1
			if pmode.Valid && pmode.Int64 >= 0 && pmode.Int64 <= 2 {
				size = int(pmode.Int64) + 1
			}
			if enc, err := protocol.EncodePathLen(int(plen.Int64), size); err == nil {
				outLen = int(enc)
			}
		}
		if outLen < 0 {
			path = ""
		}
		var latV, lonV any
		if lat.Valid && lon.Valid && (lat.Float64 != 0 || lon.Float64 != 0) {
			latV, lonV = lat.Float64, lon.Float64
		}
		if firstSeen == 0 {
			firstSeen = lastSeen
		}
		_, err := st.DB.ExecContext(ctx, `INSERT INTO contacts(public_key, name, type, flags, out_path_len, out_path, last_advert, lat, lon, first_seen, last_seen, advert_seen, favorite, blocked)
			VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
			ON CONFLICT(public_key) DO UPDATE SET
				name = CASE WHEN contacts.name = '' THEN excluded.name ELSE contacts.name END,
				first_seen = MIN(contacts.first_seen, excluded.first_seen),
				last_seen = MAX(contacts.last_seen, excluded.last_seen),
				advert_seen = MAX(contacts.advert_seen, excluded.advert_seen),
				last_advert = MAX(contacts.last_advert, excluded.last_advert),
				lat = COALESCE(contacts.lat, excluded.lat), lon = COALESCE(contacts.lon, excluded.lon),
				favorite = MAX(contacts.favorite, excluded.favorite),
				blocked = MAX(contacts.blocked, excluded.blocked)`,
			key, name, typ, flags, outLen, strings.ToLower(path), lastAdvert, latV, lonV, firstSeen, lastSeen, lastSeen, fav, blocked[key])
		if err != nil {
			return err
		}
		res.Contacts++
	}
	return rows.Err()
}

func importChannels(ctx context.Context, src *sql.DB, st *store.Store, res *Result) (map[string]int64, error) {
	rows, err := src.QueryContext(ctx, `SELECT key, name, COALESCE(muted,0), COALESCE(flood_scope_override,'') FROM channels`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]int64{}
	for rows.Next() {
		var key, name, scope string
		var muted bool
		if err := rows.Scan(&key, &name, &muted, &scope); err != nil {
			return nil, err
		}
		secret, err := hex.DecodeString(key)
		if err != nil || len(secret) != 16 {
			continue
		}
		ch, err := st.UpsertChannel(ctx, name, secret, int(packet.ChannelHash(secret)), nil)
		if err != nil {
			return nil, err
		}
		var sc *string
		if scope != "" {
			sc = &scope
		}
		if err := st.UpdateChannelMeta(ctx, ch.ID, &muted, sc); err != nil {
			return nil, err
		}
		out[strings.ToLower(key)] = ch.ID
		res.Channels++
	}
	return out, rows.Err()
}

type rtPath struct {
	Path       string   `json:"path"`
	PathLen    *int     `json:"path_len"`
	SNR        *float64 `json:"snr"`
	RSSI       *int     `json:"rssi"`
	ReceivedAt int64    `json:"received_at"`
}

func importMessages(ctx context.Context, src *sql.DB, st *store.Store, chans map[string]int64, res *Result) error {
	rows, err := src.QueryContext(ctx, `SELECT id, type, conversation_key, text, COALESCE(sender_timestamp,0), received_at, COALESCE(paths,''), COALESCE(txt_type,0),
		COALESCE(outgoing,0), COALESCE(acked,0), COALESCE(sender_name,''), COALESCE(sender_key,'') FROM messages ORDER BY id`)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var id, senderTS, receivedAt int64
		var typ, conv, text, paths, senderName, senderKey string
		var txtType, acked int
		var outgoing bool
		if err := rows.Scan(&id, &typ, &conv, &text, &senderTS, &receivedAt, &paths, &txtType, &outgoing, &acked, &senderName, &senderKey); err != nil {
			return err
		}
		if txtType == int(protocol.TxtCLIData) {
			continue // CLI replies can contain secrets; messages are readable by every role
		}
		m := &store.Message{Text: text, TxtType: txtType, SenderTimestamp: senderTS, ReceivedAt: receivedAt * 1000, SenderName: senderName, SenderKey: strings.ToLower(senderKey)}
		switch typ {
		case "PRIV":
			m.Kind, m.Conversation = "dm", strings.ToLower(conv)
		case "CHAN":
			cid, ok := chans[strings.ToLower(conv)]
			if !ok {
				res.SkippedNoChan++
				continue
			}
			m.Kind, m.Conversation = "channel", fmt.Sprint(cid)
		default:
			continue
		}
		if outgoing {
			m.Direction = "out"
			m.Status = "sent"
			if acked > 0 {
				m.Status = "delivered"
			}
		} else {
			m.Direction = "in"
			m.Status = "received"
		}
		var ps []rtPath
		if paths != "" && json.Unmarshal([]byte(paths), &ps) == nil && len(ps) > 0 {
			p := ps[0]
			m.SNR, m.RSSI, m.PathLen = p.SNR, p.RSSI, p.PathLen
			m.Path = strings.ToLower(p.Path)
		}
		_, isNew, err := st.InsertMessage(ctx, m, fmt.Sprintf("import:remoteterm:%d", id))
		if err != nil {
			return err
		}
		// Also on a re-run, so earlier imports gain the paths they dropped.
		if len(ps) > 0 {
			if err := st.SetImportedPaths(ctx, fmt.Sprintf("import:remoteterm:%d", id), paths); err != nil {
				return err
			}
		}
		if !isNew {
			res.Duplicates++
			continue
		}
		if hc := max(len(ps), acked); hc > 1 && m.Kind == "channel" {
			_, _ = st.DB.ExecContext(ctx, `UPDATE messages SET heard_count = ? WHERE dedupe_key = ?`, hc, fmt.Sprintf("import:remoteterm:%d", id))
		}
		res.Messages++
	}
	return rows.Err()
}

func importAdvertPaths(ctx context.Context, src *sql.DB, st *store.Store, res *Result) error {
	var exists int
	if err := src.QueryRowContext(ctx, `SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='contact_advert_paths'`).Scan(&exists); err != nil || exists == 0 {
		return nil
	}
	var already int
	_ = st.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM settings WHERE key = 'import.remoteterm.advert_paths'`).Scan(&already)
	if already > 0 {
		return nil // observations have no natural key; import once
	}
	rows, err := src.QueryContext(ctx, `SELECT public_key, path_hex, path_len, last_seen FROM contact_advert_paths`)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var key, ph string
		var plen int
		var last int64
		if err := rows.Scan(&key, &ph, &plen, &last); err != nil {
			return err
		}
		size := 1
		if plen > 0 && len(ph) >= 2*plen && len(ph)%(2*plen) == 0 {
			size = len(ph) / 2 / plen
		}
		hops := []string{}
		for i := 0; i+2*size <= len(ph) && len(hops) < plen; i += 2 * size {
			hops = append(hops, strings.ToLower(ph[i:i+2*size]))
		}
		err := st.InsertAdvertObservation(ctx, store.AdvertObservation{PublicKey: key, HeardAt: last * 1000, RouteType: packet.RouteFlood,
			PathLen: plen, Path: strings.Join(hops, ","), HashSize: size}, nil, nil)
		if err != nil {
			return err
		}
		res.AdvertPaths++
	}
	if err := rows.Err(); err != nil {
		return err
	}
	return st.SetSetting(ctx, "import.remoteterm.advert_paths", "done")
}
