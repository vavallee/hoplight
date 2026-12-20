// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package store

import (
	"context"
	"encoding/json"
	"strings"
)

// HistoryBatch is generated history (the simulator's seeded history) to be
// stored with its own timestamps. Every Neighbors, Traces and Telemetry row
// carries the time it should be stored under.
type HistoryBatch struct {
	Telemetry []HistoryTelemetry
	Neighbors []Neighbor
	Traces    []TraceRecord
	Adverts   []HistoryAdvert
	Radio     []RadioSample
	Contacts  []HistoryContact
	Paths     []HistoryPath
}

// HistoryPath is a stretch of time during which a contact's stored route stayed
// the same, in ms. It replaces any route row of that contact that starts at or
// after the earliest seeded one, which a radio sync before the seeding may
// have recorded as starting just now.
type HistoryPath struct {
	Key                 string
	PathLen             int
	Path                string
	FirstSeen, LastSeen int64
	HeardHops           *int
	HeardCount          int
}

// HistoryTelemetry is one telemetry row with its time in milliseconds.
type HistoryTelemetry struct {
	Key  string
	Kind string
	TS   int64
	Data any
}

// HistoryAdvert is an advert observation with its position, if any.
type HistoryAdvert struct {
	AdvertObservation
	Lat, Lon *float64
}

// HistoryContact creates a contact that carries signal figures from the last
// advert heard, unless the contact exists already. When the radio later lists
// it, the radio's record fills in the rest.
type HistoryContact struct {
	Key        string
	Name       string
	Type       int
	OutPathLen int // as the radio stores it; 0 with an empty OutPath means no stored route
	OutPath    string
	LastAdvert int64
	LastSeen   int64
	Lat, Lon   *float64
	SNR        *float64
	RSSI       *int
	Hops       int
}

// HistoryEmpty reports whether no telemetry, neighbour table or trace has been
// stored, and history has not been seeded before.
func (s *Store) HistoryEmpty(ctx context.Context) (bool, error) {
	if _, seeded, err := s.GetSetting(ctx, SettingSimHistorySeeded); err != nil || seeded {
		return false, err
	}
	for _, table := range []string{"telemetry", "neighbors", "traces"} {
		var n int
		if err := s.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM `+table).Scan(&n); err != nil {
			return false, err
		}
		if n > 0 {
			return false, nil
		}
	}
	return true, nil
}

// SettingSimHistorySeeded is the settings key recording that simulator
// history was seeded, so that emptying the tables later does not seed again.
const SettingSimHistorySeeded = "sim_history_seeded"

// InsertHistory stores a batch in one transaction and records that history
// was seeded.
func (s *Store) InsertHistory(ctx context.Context, b HistoryBatch) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	for _, t := range b.Telemetry {
		data, err := json.Marshal(t.Data)
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO telemetry(public_key, ts, kind, data) VALUES (?,?,?,?)`, strings.ToLower(t.Key), t.TS, t.Kind, string(data)); err != nil {
			return err
		}
	}
	for _, n := range b.Neighbors {
		var ago any
		if n.HeardSecsAgo != nil {
			ago = *n.HeardSecsAgo
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO neighbors(repeater_key, neighbor, snr, heard_secs_ago, ts, sf) VALUES (?,?,?,?,?,?)`,
			strings.ToLower(n.RepeaterKey), strings.ToLower(n.Neighbor), nullFloat(n.SNR), ago, n.TS, nullInt(n.SF)); err != nil {
			return err
		}
	}
	for _, t := range b.Traces {
		snrs, _ := json.Marshal(t.SNRs)
		if t.SNRs == nil {
			snrs = []byte("[]")
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO traces(ts, user_id, run_id, hash_size, path, ok, snrs, duration_ms, error, sf) VALUES (?,?,?,?,?,?,?,?,?,?)`,
			t.TS, t.UserID, t.RunID, t.HashSize, strings.Join(t.Path, ","), t.OK, string(snrs), t.DurationMS, t.Error, nullInt(t.SF)); err != nil {
			return err
		}
	}
	for _, a := range b.Adverts {
		if _, err := tx.ExecContext(ctx, `INSERT INTO advert_observations(public_key, heard_at, advert_ts, route_type, path_len, path, hash_size, snr, rssi, lat, lon) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
			strings.ToLower(a.PublicKey), a.HeardAt, a.AdvertTS, a.RouteType, a.PathLen, a.Path, a.HashSize, nullFloat(a.SNR), nullInt(a.RSSI), nullFloat(a.Lat), nullFloat(a.Lon)); err != nil {
			return err
		}
	}
	for _, r := range b.Radio {
		if len(r.Data) == 0 {
			r.Data = json.RawMessage("{}")
		}
		var txa, rxa any
		if r.TxAirSecs != nil {
			txa = *r.TxAirSecs
		}
		if r.RxAirSecs != nil {
			rxa = *r.RxAirSecs
		}
		if _, err := tx.ExecContext(ctx, `INSERT OR REPLACE INTO radio_samples(ts, noise_floor, last_rssi, last_snr, tx_air_secs, rx_air_secs, battery_mv, data) VALUES (?,?,?,?,?,?,?,?)`,
			r.TS, nullInt(r.NoiseFloor), nullInt(r.LastRSSI), nullFloat(r.LastSNR), txa, rxa, nullInt(r.BatteryMV), string(r.Data)); err != nil {
			return err
		}
	}
	for _, c := range b.Contacts {
		pathLen := -1
		if c.OutPath != "" {
			pathLen = c.OutPathLen
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO contacts(public_key, name, type, out_path_len, out_path, last_advert, lat, lon, first_seen, last_seen, advert_seen, last_snr, last_rssi, last_hops)
			VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(public_key) DO NOTHING`,
			strings.ToLower(c.Key), c.Name, c.Type, pathLen, strings.ToLower(c.OutPath), c.LastAdvert, nullFloat(c.Lat), nullFloat(c.Lon), c.LastSeen, c.LastSeen, c.LastSeen, nullFloat(c.SNR), nullInt(c.RSSI), c.Hops); err != nil {
			return err
		}
	}
	earliest := map[string]int64{}
	for _, p := range b.Paths {
		k := strings.ToLower(p.Key)
		if t, ok := earliest[k]; !ok || p.FirstSeen < t {
			earliest[k] = p.FirstSeen
		}
	}
	for k, t := range earliest {
		if _, err := tx.ExecContext(ctx, `DELETE FROM contact_paths WHERE public_key = ? AND first_seen >= ?`, k, t); err != nil {
			return err
		}
	}
	for _, p := range b.Paths {
		if _, err := tx.ExecContext(ctx, `INSERT INTO contact_paths(public_key, path_len, path, first_seen, last_seen, heard_hops, heard_count) VALUES (?,?,?,?,?,?,?)`,
			strings.ToLower(p.Key), p.PathLen, strings.ToLower(p.Path), p.FirstSeen, p.LastSeen, nullInt(p.HeardHops), p.HeardCount); err != nil {
			return err
		}
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO settings(key, value) VALUES (?, '1') ON CONFLICT(key) DO UPDATE SET value = '1'`, SettingSimHistorySeeded); err != nil {
		return err
	}
	return tx.Commit()
}
