// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package diag

import (
	"testing"
	"time"

	"github.com/vavallee/hoplight/internal/store"
)

// Attempts are reported beside the state, with the fixed clock reachNow.
func TestAttemptsSinceReply(t *testing.T) {
	key := "c0ffee01aa11bb22cc33dd44ee55ff66778899aabbccddeeff00112233445566"
	c := store.Contact{PublicKey: key, Type: 2, Favorite: true, OutPathLen: -1, LastSeen: reachNow.Unix() - 60}
	ms := func(d time.Duration) int64 { return reachNow.Add(-d).UnixMilli() }
	cases := []struct {
		name         string
		replies      map[string]int64
		reqs         *store.RequestSummary
		wantState    string
		wantAttempts int
		wantLast     *int64
		wantKind     string
	}{
		{"never asked", nil, nil, StateNeverReplied, 0, nil, ""},
		{"asked three times, never answered", nil,
			&store.RequestSummary{LastAttemptAt: ms(time.Minute), Unanswered: []int64{ms(3 * time.Hour), ms(2 * time.Hour), ms(time.Minute)}},
			StateNeverReplied, 3, ptr(ms(time.Minute)), ""},
		{"answered, then two unanswered", map[string]int64{store.ReplyStatus: ms(40 * time.Minute)},
			&store.RequestSummary{LastAttemptAt: ms(10 * time.Minute), Unanswered: []int64{ms(20 * time.Minute), ms(10 * time.Minute)}},
			StateAnswering, 2, ptr(ms(10 * time.Minute)), store.ReplyStatus},
		{"an unanswered request older than the reply is not counted", map[string]int64{store.ReplyLogin: ms(5 * time.Minute)},
			&store.RequestSummary{LastAttemptAt: ms(5 * time.Minute), Unanswered: []int64{ms(50 * time.Minute)}},
			StateAnswering, 0, ptr(ms(5 * time.Minute)), store.ReplyLogin},
		{"only a CLI answer", map[string]int64{store.ReplyCLI: ms(time.Minute)},
			&store.RequestSummary{LastAttemptAt: ms(time.Minute)}, StateAnswering, 0, ptr(ms(time.Minute)), store.ReplyCLI},
		{"silent with attempts", map[string]int64{store.ReplyTrace: ms(5 * time.Hour)},
			&store.RequestSummary{LastAttemptAt: ms(time.Hour), Unanswered: []int64{ms(time.Hour)}},
			StateHeardNotAnswering, 1, ptr(ms(time.Hour)), store.ReplyTrace},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			r := BuildReachability(ReachabilityInput{Now: reachNow, Contact: c, Replies: tc.replies, Requests: tc.reqs})
			if r.State != tc.wantState || r.AttemptsSinceReply != tc.wantAttempts || r.LastReplyKind != tc.wantKind {
				t.Errorf("state %q attempts %d kind %q; want %q %d %q", r.State, r.AttemptsSinceReply, r.LastReplyKind, tc.wantState, tc.wantAttempts, tc.wantKind)
			}
			if (r.LastAttemptAt == nil) != (tc.wantLast == nil) || (r.LastAttemptAt != nil && *r.LastAttemptAt != *tc.wantLast) {
				t.Errorf("last_attempt_at %v, want %v", deref(r.LastAttemptAt), deref(tc.wantLast))
			}
		})
	}
}

func TestReachabilityFromRequestLog(t *testing.T) {
	ctx, st := testStore(t)
	key := "c0ffee01aa11bb22cc33dd44ee55ff66778899aabbccddeeff00112233445566"
	if _, err := st.UpsertRadioContact(ctx, store.ContactFromRadio{PublicKey: key, Name: "Pine Hill RPT", Type: 2, OutPathLen: 255}); err != nil {
		t.Fatal(err)
	}
	at := func(d time.Duration) time.Time { return reachNow.Add(-d) }
	rec := func(kind string, d time.Duration, ok bool) {
		t.Helper()
		if err := st.RecordRequest(ctx, key, kind, at(d), ok, nil); err != nil {
			t.Fatal(err)
		}
	}
	rec(store.ReplyStatus, 3*time.Hour, false)
	rec(store.ReplyStatus, 2*time.Hour, false)
	r, err := ContactReachability(ctx, st, nil, key, 0, reachNow)
	if err != nil || r.State != StateNeverReplied || r.AttemptsSinceReply != 2 || r.LastAttemptAt == nil || *r.LastAttemptAt != at(2*time.Hour).UnixMilli() {
		t.Fatalf("%v %+v", err, r)
	}
	// A refused login is an answer.
	rec(store.ReplyLogin, 30*time.Minute, true)
	rec(store.ReplyStatus, 10*time.Minute, false)
	r, _ = ContactReachability(ctx, st, nil, key, 0, reachNow)
	if r.State != StateAnswering || r.LastReplyKind != store.ReplyLogin || r.AttemptsSinceReply != 1 {
		t.Fatalf("%+v", r)
	}
	briefs, err := ReachabilityBriefs(ctx, st, 0, reachNow)
	if err != nil || briefs[key].AttemptsSinceReply != 1 || briefs[key].LastReplyKind != store.ReplyLogin {
		t.Fatalf("%v %+v", err, briefs[key])
	}
}
