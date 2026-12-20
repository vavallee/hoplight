// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package diag

import (
	"context"
	"strings"
	"time"

	"github.com/vavallee/hoplight/internal/hops"
	"github.com/vavallee/hoplight/internal/store"
)

// Reachability states. They are decided by ClassifyReachability from three
// inputs only: the time of the latest recorded reply, the time the node was
// last heard, and the reply window.
//
//	reply window  W = 2 x expected interval when the node is polled
//	                  (HOPLIGHT_REPEATER_POLL), else 1 hour.
//	never_replied no reply has ever been recorded (checked first, whatever else
//	              was heard). Retention can delete old rows, so "ever" means
//	              "within what is still stored".
//	answering     the latest reply is at most W old.
//	heard_not_answering
//	              the latest reply is older than W, but the node was heard
//	              (any packet or advert) at most W ago.
//	silent        neither a reply nor anything heard within W.
//
// A "reply" is an answer to a request HopLight sent: any request in the
// request log that was answered (login, status, telemetry, neighbours, cli,
// trace, owner, acl, path; see store.ReplyKinds), and the stored status,
// telemetry and neighbour-table answers themselves, which cover answers from
// before the log existed (see store.LastReplies). A login the node refused
// counts: a refusal is an answer. A request nobody answered is not a reply; it
// is an attempt.
//
// Attempts do not change the state. They are reported beside it:
// attempts_since_reply counts the unanswered requests sent after the latest
// reply (all of them when there has been no reply) and last_attempt_at is the
// latest request of any kind. So never_replied with attempts_since_reply > 0
// means HopLight asked and was not answered, and never_replied with 0 means it
// has not asked (within what retention still stores).
const (
	StateAnswering         = "answering"
	StateHeardNotAnswering = "heard_not_answering"
	StateSilent            = "silent"
	StateNeverReplied      = "never_replied"
)

// Routes: how this radio reaches the node right now.
const (
	RouteDirect  = "direct"  // zero relays
	RouteRemote  = "remote"  // at least one relay
	RouteUnknown = "unknown" // no stored out path and no hop count heard
)

// DefaultReplyWindow is W for a node that is not polled.
const DefaultReplyWindow = time.Hour

// ClassifyReachability applies the state rules above. expected is the poll
// interval (0 when the node is not polled); replyMS and heardMS are Unix
// milliseconds, 0 meaning never. It returns the state, when that state began
// and the window used.
//
// since is the instant the better state's window ran out, not an observed
// transition: heard_not_answering began at reply+W; silent began at
// max(reply, heard)+W. It is nil for answering and never_replied, whose start
// is not derivable from the stored times.
func ClassifyReachability(now time.Time, expected time.Duration, replyMS, heardMS int64) (state string, since *int64, window time.Duration) {
	window = DefaultReplyWindow
	if expected > 0 {
		window = 2 * expected
	}
	nowMS, winMS := now.UnixMilli(), window.Milliseconds()
	switch {
	case replyMS <= 0:
		return StateNeverReplied, nil, window
	case nowMS-replyMS <= winMS:
		return StateAnswering, nil, window
	case heardMS > 0 && nowMS-heardMS <= winMS:
		s := replyMS + winMS
		return StateHeardNotAnswering, &s, window
	}
	s := max(replyMS, heardMS) + winMS
	return StateSilent, &s, window
}

// ReachabilityBrief is the part of the summary that fits in a list row.
// Times are Unix milliseconds.
type ReachabilityBrief struct {
	State string `json:"state"`
	// Since is when the state began; see ClassifyReachability. Null when not derivable.
	Since         *int64 `json:"since"`
	LastReplyAt   *int64 `json:"last_reply_at"`
	LastReplyKind string `json:"last_reply_kind,omitempty"` // one of store.ReplyKinds
	LastHeardAt   *int64 `json:"last_heard_at"`
	// ExpectedIntervalSecs is the poll interval, null when HopLight does not poll this node.
	ExpectedIntervalSecs *int64 `json:"expected_interval_secs"`
	ReplyWindowSecs      int64  `json:"reply_window_secs"`
	// AttemptsSinceReply is the number of requests HopLight sent that nobody
	// answered since the latest reply; every unanswered request when there has
	// been none. 0 when it has not asked.
	AttemptsSinceReply int `json:"attempts_since_reply"`
	// LastAttemptAt is when HopLight last sent this node a request of any
	// kind, answered or not; null when it never has (or retention removed it).
	LastAttemptAt *int64 `json:"last_attempt_at"`
}

// Reachability is the full per-node summary.
type Reachability struct {
	PublicKey string `json:"public_key"`
	ReachabilityBrief
	LastAdvertAt *int64 `json:"last_advert_at"` // ms, latest advert heard

	// Route says how this radio reaches the node: direct, remote or unknown.
	Route string `json:"route"`
	// Hops is the relay count behind Route, null when unknown.
	Hops *int `json:"hops"`
	// RouteSource is where Hops came from: out_path (the stored route, which
	// is what a direct message uses) or last_hops (the hop count of the last
	// packet heard from the node). Empty when unknown.
	RouteSource string `json:"route_source"`
	OutPathLen  int    `json:"out_path_len"` // as the radio stores it; -1 unknown
	OutPath     string `json:"out_path"`     // concatenated hex hops
	HashSize    int    `json:"hash_size"`    // bytes per hop in out_path
	// Path is the stored out path, first relay out of this radio first, with
	// relay names where the hashes resolve.
	Path     []store.PathHop `json:"path"`
	LastHops *int            `json:"last_hops"`
	// PathDisagrees is true when both a stored out path and last_hops exist
	// and their hop counts differ.
	PathDisagrees    bool   `json:"path_disagrees"`
	HasSavedPassword bool   `json:"has_saved_password"`
	ClockSkewSecs    *int64 `json:"clock_skew_secs"` // positive: the node's clock is ahead
	ClockStatus      string `json:"clock_status,omitempty"`
}

// ReachabilityInput gathers what BuildReachability needs, so it can run on
// fixed data.
type ReachabilityInput struct {
	Now     time.Time
	Contact store.Contact
	// Poll is HOPLIGHT_REPEATER_POLL; it applies only to favourite, unblocked
	// repeaters and room servers, which are the nodes the poller asks.
	Poll     time.Duration
	Replies  map[string]int64      // store.LastReplies for this node: kind -> ms
	Requests *store.RequestSummary // store.RequestSummaries for this node; nil: none sent
	AdvertAt int64                 // ms, 0 = none
	Clock    *Clock
	Resolver *hops.Resolver // nil: relay names are not resolved
}

func polled(c store.Contact, poll time.Duration) bool {
	return poll > 0 && c.Favorite && !c.Blocked && (c.Type == 2 || c.Type == 3)
}

func briefOf(c store.Contact, now time.Time, poll time.Duration, replies map[string]int64, reqs *store.RequestSummary, advertAt int64) ReachabilityBrief {
	var b ReachabilityBrief
	var expected time.Duration
	if polled(c, poll) {
		expected = poll
		v := int64(poll / time.Second)
		b.ExpectedIntervalSecs = &v
	}
	var replyMS int64
	// Ties resolve in this order.
	for _, kind := range store.ReplyKinds {
		if ts := replies[kind]; ts > replyMS {
			replyMS, b.LastReplyKind = ts, kind
		}
	}
	heardMS := max(c.LastSeen*1000, advertAt)
	var window time.Duration
	b.State, b.Since, window = ClassifyReachability(now, expected, replyMS, heardMS)
	b.ReplyWindowSecs = int64(window / time.Second)
	if replyMS > 0 {
		b.LastReplyAt = &replyMS
	}
	if reqs != nil {
		for _, at := range reqs.Unanswered {
			if at > replyMS {
				b.AttemptsSinceReply++
			}
		}
		if reqs.LastAttemptAt > 0 {
			v := reqs.LastAttemptAt
			b.LastAttemptAt = &v
		}
	}
	if heardMS > 0 {
		b.LastHeardAt = &heardMS
	}
	return b
}

// BuildReachability assembles the summary from already-loaded data.
func BuildReachability(in ReachabilityInput) Reachability {
	c := in.Contact
	r := Reachability{
		PublicKey:         c.PublicKey,
		ReachabilityBrief: briefOf(c, in.Now, in.Poll, in.Replies, in.Requests, in.AdvertAt),
		OutPathLen:        c.OutPathLen,
		OutPath:           c.OutPath,
		HashSize:          1,
		Path:              []store.PathHop{},
		LastHops:          c.LastHops,
		HasSavedPassword:  c.HasAdminSecret,
		Route:             RouteUnknown,
	}
	if in.AdvertAt > 0 {
		v := in.AdvertAt
		r.LastAdvertAt = &v
	}
	if in.Clock != nil {
		v := in.Clock.SkewSecs
		r.ClockSkewSecs, r.ClockStatus = &v, in.Clock.Status
	}

	// The radio stores out_path_len as hop count (low 6 bits) and hash size - 1
	// (top 2 bits); 0xFF and negatives mean no stored route.
	var count *int
	if c.OutPathLen >= 0 && c.OutPathLen != 0xff {
		n := c.OutPathLen & 0x3f
		count, r.HashSize, r.RouteSource = &n, c.OutPathLen>>6+1, "out_path"
		hashes := splitHops(c.OutPath, r.HashSize, n)
		r.Path = resolveOut(in.Resolver, hashes, c.PublicKey)
	} else if c.LastHops != nil {
		n := *c.LastHops
		count, r.RouteSource = &n, "last_hops"
	}
	if count != nil {
		r.Hops = count
		r.Route = RouteRemote
		if *count == 0 {
			r.Route = RouteDirect
		}
		r.PathDisagrees = r.RouteSource == "out_path" && c.LastHops != nil && *c.LastHops != *count
	}
	return r
}

// ResolveStoredPath names the relays of a stored out path (hex hops of hashSize
// bytes, count of them) to the node target. res may be nil.
func ResolveStoredPath(res *hops.Resolver, outPath string, hashSize, count int, target string) []store.PathHop {
	return resolveOut(res, splitHops(outPath, hashSize, count), target)
}

func splitHops(hexPath string, size, count int) []string {
	hexPath = strings.ToLower(hexPath)
	w := size * 2
	out := []string{}
	for i := 0; i+w <= len(hexPath) && len(out) < count; i += w {
		out = append(out, hexPath[i:i+w])
	}
	return out
}

// resolveOut names the relays of an out path. The resolver resolves a path
// heard by this radio (sender first, this radio last), so the out path, which
// runs from this radio to the node, is reversed for it and back again.
func resolveOut(res *hops.Resolver, hashes []string, target string) []store.PathHop {
	out := make([]store.PathHop, len(hashes))
	if res == nil {
		for i, h := range hashes {
			out[i] = store.PathHop{Hash: h, By: hops.ByUnknown}
		}
		return out
	}
	rev := make([]string, len(hashes))
	for i, h := range hashes {
		rev[len(hashes)-1-i] = h
	}
	for i, h := range res.Path(rev, target) {
		out[len(hashes)-1-i] = h
	}
	return out
}

const reachClockWindow = 7 * 24 * time.Hour

// ContactReachability loads one node's summary. It returns store.ErrNotFound
// for an unknown key. res may be nil.
func ContactReachability(ctx context.Context, st *store.Store, res *hops.Resolver, key string, poll time.Duration, now time.Time) (*Reachability, error) {
	c, err := st.ContactByKey(ctx, key)
	if err != nil {
		return nil, err
	}
	replies, err := st.LastReplies(ctx, c.PublicKey)
	if err != nil {
		return nil, err
	}
	reqs, err := st.RequestSummaries(ctx, c.PublicKey)
	if err != nil {
		return nil, err
	}
	adverts, err := st.LastAdvertHeard(ctx, c.PublicKey)
	if err != nil {
		return nil, err
	}
	obs, err := st.AdvertObservations(ctx, now.Add(-reachClockWindow).UnixMilli(), c.PublicKey, 20000)
	if err != nil {
		return nil, err
	}
	in := ReachabilityInput{Now: now, Contact: *c, Poll: poll, Replies: replies[c.PublicKey], Requests: reqs[c.PublicKey], AdvertAt: adverts[c.PublicKey], Resolver: res}
	if f := foldClocks(obs, map[string]store.Contact{c.PublicKey: *c}); f[c.PublicKey] != nil {
		in.Clock = f[c.PublicKey]
	}
	r := BuildReachability(in)
	return &r, nil
}

// ReachabilityBriefs summarises every contact in a fixed number of queries, keyed by
// public key, for list views.
func ReachabilityBriefs(ctx context.Context, st *store.Store, poll time.Duration, now time.Time) (map[string]ReachabilityBrief, error) {
	contacts, err := st.ListContacts(ctx, store.ContactFilter{})
	if err != nil {
		return nil, err
	}
	replies, err := st.LastReplies(ctx, "")
	if err != nil {
		return nil, err
	}
	reqs, err := st.RequestSummaries(ctx, "")
	if err != nil {
		return nil, err
	}
	adverts, err := st.LastAdvertHeard(ctx, "")
	if err != nil {
		return nil, err
	}
	out := make(map[string]ReachabilityBrief, len(contacts))
	for _, c := range contacts {
		out[c.PublicKey] = briefOf(c, now, poll, replies[c.PublicKey], reqs[c.PublicKey], adverts[c.PublicKey])
	}
	return out, nil
}
