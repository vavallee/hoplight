// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package store

import (
	"context"
	"encoding/json"
	"io/fs"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/vavallee/hoplight/internal/secretbox"
)

const (
	keyHilltop = "c0ffee01aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	keyRidge   = "b0b0cafebbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
)

func newBox(t *testing.T, fill byte) *secretbox.Box {
	t.Helper()
	box, err := secretbox.New([]byte(strings.Repeat(string([]byte{fill}), 32)))
	if err != nil {
		t.Fatal(err)
	}
	return box
}

// fixedClock makes store timestamps predictable until the test ends.
func fixedClock(t *testing.T, at time.Time) *time.Time {
	t.Helper()
	cur := at
	old := now
	now = func() time.Time { return cur }
	t.Cleanup(func() { now = old })
	return &cur
}

func TestOpenAppliesEveryMigrationToAnEmptyDatabase(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	files, err := fs.Glob(migrationFS, "migrations/*.sql")
	if err != nil || len(files) == 0 {
		t.Fatalf("no migrations embedded: %v", err)
	}
	var applied int
	if err := s.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM schema_migrations`).Scan(&applied); err != nil {
		t.Fatal(err)
	}
	if applied != len(files) {
		t.Errorf("applied %d migrations, embedded %d", applied, len(files))
	}
	for _, table := range []string{"users", "sessions", "api_tokens", "contacts", "channels", "messages", "packets", "traces", "neighbors", "settings"} {
		var n int
		if err := s.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name = ?`, table).Scan(&n); err != nil || n != 1 {
			t.Errorf("table %s missing (%v)", table, err)
		}
	}
}

func TestReopeningKeepsDataAndDoesNotReapplyMigrations(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "r.db")
	box := newBox(t, 1)
	s, err := Open(ctx, path, box)
	if err != nil {
		t.Fatal(err)
	}
	if err := s.SetSetting(ctx, "greeting", "hello"); err != nil {
		t.Fatal(err)
	}
	if err := s.Close(); err != nil {
		t.Fatal(err)
	}
	s, err = Open(ctx, path, box)
	if err != nil {
		t.Fatalf("second open: %v", err)
	}
	defer func() { _ = s.Close() }()
	if v, ok, err := s.GetSetting(ctx, "greeting"); err != nil || !ok || v != "hello" {
		t.Fatalf("setting lost: %q %v %v", v, ok, err)
	}
	var applied int
	_ = s.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM schema_migrations`).Scan(&applied)
	files, _ := fs.Glob(migrationFS, "migrations/*.sql")
	if applied != len(files) {
		t.Errorf("schema_migrations has %d rows after reopening, want %d", applied, len(files))
	}
}

func TestSettings(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	if _, ok, err := s.GetSetting(ctx, "missing"); err != nil || ok {
		t.Fatalf("unset setting: ok=%v err=%v", ok, err)
	}
	for _, v := range []string{"one", "two", ""} {
		if err := s.SetSetting(ctx, "k", v); err != nil {
			t.Fatal(err)
		}
		if got, ok, _ := s.GetSetting(ctx, "k"); !ok || got != v {
			t.Errorf("after setting %q: %q %v", v, got, ok)
		}
	}
}

func radioContact(key, name string, lastmod int64) ContactFromRadio {
	return ContactFromRadio{PublicKey: key, Name: name, Type: 2, OutPathLen: -1, LastAdvert: 1000, LastMod: lastmod}
}

func TestRadioContactUpsertIsCaseInsensitiveAndIdempotent(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	fixedClock(t, time.Unix(5000, 0))
	if _, err := s.UpsertRadioContact(ctx, radioContact(strings.ToUpper(keyHilltop), "Hilltop", 10)); err != nil {
		t.Fatal(err)
	}
	c, err := s.UpsertRadioContact(ctx, radioContact(keyHilltop, "Hilltop", 10))
	if err != nil {
		t.Fatal(err)
	}
	all, _ := s.ListContacts(ctx, ContactFilter{})
	if len(all) != 1 {
		t.Fatalf("%d contacts, want 1", len(all))
	}
	if c.PublicKey != keyHilltop || !c.OnRadio || c.TypeName != "repeater" || c.FirstSeen != 5000 {
		t.Errorf("unexpected contact %+v", c)
	}
	if c.Lat != nil || c.Lon != nil {
		t.Error("a 0,0 position should be stored as unknown")
	}
}

func TestRadioContactUpsertKeepsAdvertDataWhenRecordUnchanged(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	fixedClock(t, time.Unix(5000, 0))
	first := radioContact(keyHilltop, "Hilltop", 10)
	first.Lat, first.Lon = 51.5, -2.5
	if _, err := s.UpsertRadioContact(ctx, first); err != nil {
		t.Fatal(err)
	}
	if _, _, err := s.AdvertSeen(ctx, keyHilltop, "Hilltop Renamed", 2, 2000, nil, nil, nil, nil, 1); err != nil {
		t.Fatal(err)
	}
	stale := radioContact(keyHilltop, "Hilltop", 10)
	c, err := s.UpsertRadioContact(ctx, stale)
	if err != nil {
		t.Fatal(err)
	}
	if c.Name != "Hilltop Renamed" || c.LastAdvert != 2000 {
		t.Errorf("an unchanged radio record overwrote a newer advert: %s %d", c.Name, c.LastAdvert)
	}
	if c.Lat == nil || *c.Lat != 51.5 {
		t.Error("position lost")
	}
	changed := radioContact(keyHilltop, "Hilltop Mk2", 11)
	if c, _ = s.UpsertRadioContact(ctx, changed); c.Name != "Hilltop Mk2" {
		t.Errorf("a changed radio record was ignored: %s", c.Name)
	}
}

func TestAdvertSeenReportsNewContactsOnce(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	_, isNew, err := s.AdvertSeen(ctx, keyRidge, "Ridge", 2, 100, nil, nil, nil, nil, 2)
	if err != nil || !isNew {
		t.Fatalf("first advert: new=%v err=%v", isNew, err)
	}
	c, isNew, err := s.AdvertSeen(ctx, strings.ToUpper(keyRidge), "Ridge", 2, 200, nil, nil, nil, nil, 3)
	if err != nil || isNew {
		t.Fatalf("second advert: new=%v err=%v", isNew, err)
	}
	if c.LastHops == nil || *c.LastHops != 3 {
		t.Errorf("hops = %v", c.LastHops)
	}
}

func TestAdvertSeenWithoutHopCountKeepsThePreviousOne(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	if _, _, err := s.AdvertSeen(ctx, keyRidge, "Ridge", 2, 100, nil, nil, nil, nil, 2); err != nil {
		t.Fatal(err)
	}
	c, _, err := s.AdvertSeen(ctx, keyRidge, "Ridge", 2, 200, nil, nil, nil, nil, -1)
	if err != nil {
		t.Fatal(err)
	}
	if c.LastHops == nil || *c.LastHops != 2 {
		t.Errorf("a negative hop count (from the radio) replaced the real one: %v", c.LastHops)
	}
}

func TestListContactsFiltersAndEscapesPatterns(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	for _, c := range []struct {
		key, name string
		typ       int
	}{{keyHilltop, "Hilltop_1", 2}, {keyRidge, "Ridge 100%", 1}} {
		if _, _, err := s.AdvertSeen(ctx, c.key, c.name, c.typ, 100, nil, nil, nil, nil, 0); err != nil {
			t.Fatal(err)
		}
	}
	count := func(f ContactFilter) int {
		got, err := s.ListContacts(ctx, f)
		if err != nil {
			t.Fatal(err)
		}
		return len(got)
	}
	if n := count(ContactFilter{Type: 2}); n != 1 {
		t.Errorf("type filter: %d", n)
	}
	if n := count(ContactFilter{Query: "hilltop"}); n != 1 {
		t.Errorf("name search is case insensitive: %d", n)
	}
	if n := count(ContactFilter{Query: "C0FFEE"}); n != 1 {
		t.Errorf("key prefix search: %d", n)
	}
	if n := count(ContactFilter{Query: "%"}); n != 1 {
		t.Errorf("a literal %% must not match everything: %d", n)
	}
	if n := count(ContactFilter{Query: "_"}); n != 1 {
		t.Errorf("a literal _ must not match every character: %d", n)
	}
	if n := count(ContactFilter{Limit: 1}); n != 1 {
		t.Errorf("limit: %d", n)
	}
	off := false
	if n := count(ContactFilter{OnRadio: &off}); n != 2 {
		t.Errorf("on_radio filter: %d", n)
	}
}

func TestContactsByPrefixRejectsNonHex(t *testing.T) {
	s := testStore(t)
	for _, p := range []string{"", "xyz", "c0ffee0"} {
		if _, err := s.ContactsByPrefix(context.Background(), p); err == nil {
			t.Errorf("prefix %q accepted", p)
		}
	}
	if _, err := s.ContactsByPrefix(context.Background(), "C0FFEE01"); err != nil {
		t.Errorf("valid prefix: %v", err)
	}
}

func TestAdminSecretIsEncryptedAtRest(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	if _, _, err := s.AdvertSeen(ctx, keyHilltop, "Hilltop", 2, 100, nil, nil, nil, nil, 0); err != nil {
		t.Fatal(err)
	}
	if _, ok, err := s.AdminSecret(ctx, keyHilltop); err != nil || ok {
		t.Fatalf("secret present before it was set: %v %v", ok, err)
	}
	pw := "hunter2-repeater"
	if err := s.SetAdminSecret(ctx, strings.ToUpper(keyHilltop), &pw); err != nil {
		t.Fatal(err)
	}
	var raw []byte
	if err := s.DB.QueryRowContext(ctx, `SELECT admin_secret FROM contacts`).Scan(&raw); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), "hunter2") {
		t.Fatal("password stored in plain text")
	}
	got, ok, err := s.AdminSecret(ctx, keyHilltop)
	if err != nil || !ok || got != pw {
		t.Fatalf("read back: %q %v %v", got, ok, err)
	}
}

func TestAdminSecretNeverAppearsInContactReads(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	_, _, _ = s.AdvertSeen(ctx, keyHilltop, "Hilltop", 2, 100, nil, nil, nil, nil, 0)
	pw := "hunter2-repeater"
	if err := s.SetAdminSecret(ctx, keyHilltop, &pw); err != nil {
		t.Fatal(err)
	}
	list, err := s.ListContacts(ctx, ContactFilter{})
	if err != nil || len(list) != 1 || !list[0].HasAdminSecret {
		t.Fatalf("flag not set: %+v %v", list, err)
	}
	one, _ := s.ContactByKey(ctx, keyHilltop)
	byPrefix, _ := s.ContactsByPrefix(ctx, "c0ffee01")
	for name, v := range map[string]any{"list": list, "one": one, "prefix": byPrefix} {
		b, _ := json.Marshal(v)
		if strings.Contains(string(b), "hunter2") || strings.Contains(strings.ToLower(string(b)), "admin_secret") {
			t.Errorf("%s JSON exposes the secret: %s", name, b)
		}
	}
}

func TestAdminSecretCanBeClearedAndNeedsTheRightKey(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "k.db")
	s, err := Open(ctx, path, newBox(t, 1))
	if err != nil {
		t.Fatal(err)
	}
	_, _, _ = s.AdvertSeen(ctx, keyHilltop, "Hilltop", 2, 100, nil, nil, nil, nil, 0)
	pw := "hunter2-repeater"
	_ = s.SetAdminSecret(ctx, keyHilltop, &pw)
	_ = s.Close()

	other, err := Open(ctx, path, newBox(t, 2))
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = other.Close() }()
	if v, ok, err := other.AdminSecret(ctx, keyHilltop); err == nil || ok || v != "" {
		t.Fatalf("a different key opened the secret: %q %v %v", v, ok, err)
	}
	if err := other.SetAdminSecret(ctx, keyHilltop, nil); err != nil {
		t.Fatal(err)
	}
	c, _ := other.ContactByKey(ctx, keyHilltop)
	if c.HasAdminSecret {
		t.Error("secret still flagged after clearing")
	}
	if _, ok, err := other.AdminSecret(ctx, keyHilltop); ok || err != nil {
		t.Errorf("cleared secret: ok=%v err=%v", ok, err)
	}
}

func TestTraceRoundTrip(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	clock := fixedClock(t, time.UnixMilli(1_700_000_000_000))
	dur, run := int64(850), int64(7)
	ok, err := s.InsertTrace(ctx, &TraceRecord{RunID: &run, HashSize: 1, Path: []string{"c0", "b0"}, OK: true, SNRs: []float64{5.5, -2}, DurationMS: &dur})
	if err != nil || ok == 0 {
		t.Fatalf("insert: %v", err)
	}
	*clock = clock.Add(time.Second)
	if _, err := s.InsertTrace(ctx, &TraceRecord{HashSize: 2, Error: "timeout"}); err != nil {
		t.Fatal(err)
	}
	all, err := s.ListTraces(ctx, 0, 0)
	if err != nil || len(all) != 2 {
		t.Fatalf("list: %d %v", len(all), err)
	}
	if all[0].Error != "timeout" || all[0].OK || len(all[0].Path) != 0 {
		t.Errorf("newest first, failed trace: %+v", all[0])
	}
	got := all[1]
	if strings.Join(got.Path, ",") != "c0,b0" || !got.OK || len(got.SNRs) != 2 || got.SNRs[0] != 5.5 || got.DurationMS == nil || *got.DurationMS != 850 || *got.RunID != 7 {
		t.Errorf("stored trace differs: %+v", got)
	}
	byRun, _ := s.ListTraces(ctx, 10, 7)
	if len(byRun) != 1 || byRun[0].ID != ok {
		t.Errorf("run filter: %+v", byRun)
	}
	since, _ := s.TracesSince(ctx, 1_700_000_000_500, 0)
	if len(since) != 1 || since[0].Error != "timeout" {
		t.Errorf("TracesSince: %+v", since)
	}
}

func TestListTracesCapsTheLimit(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	for i := 0; i < 101; i++ {
		if _, err := s.InsertTrace(ctx, &TraceRecord{HashSize: 1}); err != nil {
			t.Fatal(err)
		}
	}
	for _, limit := range []int{0, -5, 5000} {
		got, _ := s.ListTraces(ctx, limit, 0)
		if len(got) != 100 {
			t.Errorf("limit %d returned %d, want the default 100", limit, len(got))
		}
	}
}

func TestNeighbourSnapshotsReplaceEachOtherInLatestButNotInHistory(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	clock := fixedClock(t, time.UnixMilli(1_000_000))
	snr, ago := 6.25, int64(30)
	if err := s.ReplaceNeighbors(ctx, strings.ToUpper(keyHilltop), []Neighbor{{Neighbor: "B0B0CAFE", SNR: &snr, HeardSecsAgo: &ago}, {Neighbor: "aa"}}); err != nil {
		t.Fatal(err)
	}
	*clock = clock.Add(time.Hour)
	if err := s.ReplaceNeighbors(ctx, keyHilltop, []Neighbor{{Neighbor: "b0b0cafe"}}); err != nil {
		t.Fatal(err)
	}
	if err := s.ReplaceNeighbors(ctx, keyRidge, []Neighbor{{Neighbor: "c0ffee01"}}); err != nil {
		t.Fatal(err)
	}
	latest, err := s.LatestNeighbors(ctx, keyHilltop)
	if err != nil || len(latest) != 1 || latest[0].Neighbor != "b0b0cafe" || latest[0].SNR != nil {
		t.Fatalf("latest: %+v %v", latest, err)
	}
	every, _ := s.LatestNeighbors(ctx, "")
	if len(every) != 2 {
		t.Errorf("latest for every repeater: %d rows, want one per repeater", len(every))
	}
	hist, _ := s.NeighborHistory(ctx, keyHilltop, 0)
	if len(hist) != 3 || hist[0].SNR == nil || *hist[0].SNR != 6.25 || *hist[0].HeardSecsAgo != 30 {
		t.Fatalf("history: %+v", hist)
	}
	recent, _ := s.NeighborHistory(ctx, keyHilltop, clock.UnixMilli())
	if len(recent) != 1 {
		t.Errorf("history since: %d", len(recent))
	}
}

func TestPurgeDropsOnlyOldNeighboursAndTraces(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	clock := fixedClock(t, time.UnixMilli(1_000_000))
	_ = s.ReplaceNeighbors(ctx, keyHilltop, []Neighbor{{Neighbor: "aa"}})
	_, _ = s.InsertTrace(ctx, &TraceRecord{HashSize: 1})
	*clock = clock.Add(48 * time.Hour)
	_ = s.ReplaceNeighbors(ctx, keyHilltop, []Neighbor{{Neighbor: "bb"}})
	_, _ = s.InsertTrace(ctx, &TraceRecord{HashSize: 1})
	if err := s.Purge(ctx, clock.Add(-24*time.Hour)); err != nil {
		t.Fatal(err)
	}
	if h, _ := s.NeighborHistory(ctx, keyHilltop, 0); len(h) != 1 || h[0].Neighbor != "bb" {
		t.Errorf("neighbours after purge: %+v", h)
	}
	if tr, _ := s.ListTraces(ctx, 0, 0); len(tr) != 1 {
		t.Errorf("traces after purge: %d", len(tr))
	}
}

func TestInsertMessageDeduplicates(t *testing.T) {
	ctx := context.Background()
	s := testStore(t)
	m := func() *Message {
		return &Message{Kind: "channel", Conversation: "ch:1", Direction: "in", SenderName: "Ridge", Text: "hello", Status: "received"}
	}
	first, isNew, err := s.InsertMessage(ctx, m(), "dedupe-1")
	if err != nil || !isNew {
		t.Fatalf("first: new=%v err=%v", isNew, err)
	}
	again, isNew, err := s.InsertMessage(ctx, m(), "dedupe-1")
	if err != nil || isNew || again.ID != first.ID || again.HeardCount != 2 {
		t.Fatalf("duplicate: id=%d new=%v heard=%d err=%v", again.ID, isNew, again.HeardCount, err)
	}
	if _, isNew, _ = s.InsertMessage(ctx, m(), "dedupe-2"); !isNew {
		t.Error("a different dedupe key should be a new message")
	}
}
