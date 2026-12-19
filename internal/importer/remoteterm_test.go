// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package importer

import (
	"context"
	"database/sql"
	"path/filepath"
	"strings"
	"testing"

	"github.com/vavallee/hoplight/internal/secretbox"
	"github.com/vavallee/hoplight/internal/store"
)

const (
	keyHilltop  = "c0ffee01aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	keyRidge    = "b0b0cafebbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	channelKey  = "0123456789abcdef0123456789abcdef"
	unknownChan = "ffffffffffffffffffffffffffffffff"
)

var sourceSchema = `
CREATE TABLE contacts (public_key TEXT, name TEXT, type INTEGER, flags INTEGER, direct_path TEXT, direct_path_len INTEGER, direct_path_hash_mode INTEGER,
	last_advert INTEGER, lat REAL, lon REAL, last_seen INTEGER, first_seen INTEGER, favorite INTEGER);
CREATE TABLE channels (key TEXT, name TEXT, muted INTEGER, flood_scope_override TEXT);
CREATE TABLE messages (id INTEGER PRIMARY KEY, type TEXT, conversation_key TEXT, text TEXT, sender_timestamp INTEGER, received_at INTEGER,
	paths TEXT, txt_type INTEGER, outgoing INTEGER, acked INTEGER, sender_name TEXT, sender_key TEXT);
CREATE TABLE app_settings (id INTEGER PRIMARY KEY, blocked_keys TEXT);
CREATE TABLE contact_advert_paths (public_key TEXT, path_hex TEXT, path_len INTEGER, last_seen INTEGER);
INSERT INTO app_settings VALUES (1, '["` + keyRidge + `"]');
INSERT INTO contacts VALUES ('` + strings.ToUpper(keyHilltop) + `', 'Hilltop', 2, 0, 'aabb', 2, 0, 1000, 51.5, -2.5, 2000, 500, 1);
INSERT INTO contacts VALUES ('` + keyRidge + `', 'Ridge', 1, 0, '', NULL, NULL, 900, 0, 0, 1500, 0, 0);
INSERT INTO contacts VALUES ('c0ffee01', 'Prefix only', 1, 0, '', NULL, NULL, 0, NULL, NULL, 0, 0, 0);
INSERT INTO channels VALUES ('` + channelKey + `', 'Local', 1, '');
INSERT INTO channels VALUES ('not-hex', 'Broken', 0, '');
INSERT INTO messages VALUES (1, 'CHAN', '` + channelKey + `', 'hello mesh', 100, 1700000000, '[{"path":"AABB","path_len":2,"snr":4.5,"rssi":-90,"received_at":1}]', 0, 0, 0, 'Ridge', '');
INSERT INTO messages VALUES (2, 'PRIV', '` + keyRidge + `', 'hi there', 101, 1700000100, '', 0, 1, 1, 'Me', '');
INSERT INTO messages VALUES (3, 'PRIV', '` + keyRidge + `', 'password is hunter2', 102, 1700000200, '', 1, 0, 0, 'Ridge', '` + keyRidge + `');
INSERT INTO messages VALUES (4, 'CHAN', '` + unknownChan + `', 'lost', 103, 1700000300, '', 0, 0, 0, 'Ridge', '');
INSERT INTO messages VALUES (5, 'OTHER', 'x', 'ignored', 104, 1700000400, '', 0, 0, 0, '', '');
INSERT INTO contact_advert_paths VALUES ('` + keyHilltop + `', 'aabbcc', 3, 1700000500);
`

func makeSource(t *testing.T, schema string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "remoteterm.db")
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if _, err := db.Exec(schema); err != nil {
		t.Fatal(err)
	}
	return path
}

func newStore(t *testing.T) *store.Store {
	t.Helper()
	box, err := secretbox.New(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(context.Background(), filepath.Join(t.TempDir(), "h.db"), box)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	return st
}

func TestRemoteTermImportsWhatItShould(t *testing.T) {
	ctx := context.Background()
	st := newStore(t)
	res, err := RemoteTerm(ctx, makeSource(t, sourceSchema), st)
	if err != nil {
		t.Fatal(err)
	}
	want := Result{Contacts: 2, Channels: 1, Messages: 2, AdvertPaths: 1, SkippedNoChan: 1}
	if *res != want {
		t.Fatalf("result %+v, want %+v", *res, want)
	}

	hill, err := st.ContactByKey(ctx, keyHilltop)
	if err != nil {
		t.Fatalf("key was not lower-cased: %v", err)
	}
	if hill.Name != "Hilltop" || !hill.Favorite || hill.Lat == nil || *hill.Lat != 51.5 || hill.OutPath != "aabb" || hill.OutPathLen != 2 {
		t.Errorf("Hilltop: %+v", hill)
	}
	ridge, _ := st.ContactByKey(ctx, keyRidge)
	if !ridge.Blocked || ridge.Lat != nil || ridge.OutPathLen != -1 || ridge.FirstSeen != 1500 {
		t.Errorf("Ridge should be blocked, positionless, flood-routed, first seen = last seen: %+v", ridge)
	}
	if all, _ := st.ListContacts(ctx, store.ContactFilter{}); len(all) != 2 {
		t.Errorf("a prefix-only placeholder was imported: %d contacts", len(all))
	}
}

func TestRemoteTermNeverImportsCLIReplies(t *testing.T) {
	ctx := context.Background()
	st := newStore(t)
	if _, err := RemoteTerm(ctx, makeSource(t, sourceSchema), st); err != nil {
		t.Fatal(err)
	}
	msgs, err := st.ListMessages(ctx, store.MessageFilter{Kind: "dm", Conversation: keyRidge})
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range msgs {
		if strings.Contains(m.Text, "hunter2") {
			t.Fatal("a CLI reply, which may hold a password, was imported")
		}
	}
	if len(msgs) != 1 || msgs[0].Direction != "out" || msgs[0].Status != "delivered" || msgs[0].ReceivedAt != 1700000100*1000 {
		t.Errorf("direct messages: %+v", msgs)
	}
}

func TestRemoteTermChannelMessageKeepsSignalAndMutesChannel(t *testing.T) {
	ctx := context.Background()
	st := newStore(t)
	if _, err := RemoteTerm(ctx, makeSource(t, sourceSchema), st); err != nil {
		t.Fatal(err)
	}
	chans, _ := st.ListChannels(ctx)
	if len(chans) != 1 || !chans[0].Muted || chans[0].Name != "Local" {
		t.Fatalf("channels: %+v", chans)
	}
	msgs, _ := st.ListMessages(ctx, store.MessageFilter{Kind: "channel"})
	if len(msgs) != 1 {
		t.Fatalf("channel messages: %d", len(msgs))
	}
	m := msgs[0]
	if m.Text != "hello mesh" || m.Direction != "in" || m.SNR == nil || *m.SNR != 4.5 || m.RSSI == nil || *m.RSSI != -90 || m.Path != "aabb" {
		t.Errorf("message: %+v", m)
	}
}

func TestRemoteTermRerunImportsNothingTwice(t *testing.T) {
	ctx := context.Background()
	st := newStore(t)
	src := makeSource(t, sourceSchema)
	if _, err := RemoteTerm(ctx, src, st); err != nil {
		t.Fatal(err)
	}
	res, err := RemoteTerm(ctx, src, st)
	if err != nil {
		t.Fatal(err)
	}
	if res.Messages != 0 || res.Duplicates != 2 || res.AdvertPaths != 0 {
		t.Fatalf("second run: %+v", *res)
	}
	if all, _ := st.ListContacts(ctx, store.ContactFilter{}); len(all) != 2 {
		t.Errorf("contacts duplicated: %d", len(all))
	}
}

func TestRemoteTermRejectsOtherDatabases(t *testing.T) {
	st := newStore(t)
	other := makeSource(t, `CREATE TABLE contacts (public_key TEXT);`)
	_, err := RemoteTerm(context.Background(), other, st)
	if err == nil || !strings.Contains(err.Error(), "does not look like a RemoteTerm database") {
		t.Fatalf("got %v", err)
	}
	if _, err := RemoteTerm(context.Background(), filepath.Join(t.TempDir(), "missing.db"), st); err == nil {
		t.Fatal("a missing file was accepted")
	}
}

func TestRemoteTermLeavesNothingBehindWhenAStepFails(t *testing.T) {
	ctx := context.Background()
	st := newStore(t)
	broken := strings.Replace(sourceSchema, "paths TEXT, txt_type INTEGER", "paths TEXT, txt_type_renamed INTEGER", 1)
	if _, err := RemoteTerm(ctx, makeSource(t, broken), st); err == nil {
		t.Fatal("expected a failure")
	}
	if all, _ := st.ListContacts(ctx, store.ContactFilter{}); len(all) != 0 {
		t.Errorf("contacts were kept after a failed import: %d", len(all))
	}
	if chans, _ := st.ListChannels(ctx); len(chans) != 0 {
		t.Errorf("channels were kept after a failed import: %d", len(chans))
	}
}
