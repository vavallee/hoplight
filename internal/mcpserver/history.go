// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package mcpserver

import (
	"context"
	"encoding/json"
	"errors"
	"net/url"
	"slices"
	"sort"
	"strconv"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// historyFields are the status fields repeater_history returns.
var historyFields = []string{"noise_floor", "packets_recv", "recv_errors", "flood_dups", "uptime_secs", "battery_mv"}

// historyFetchLimit is the most samples asked of the API (its own cap).
const historyFetchLimit = 20000

type sample struct {
	ts     int64 // Unix ms
	values map[string]float64
}

type stats struct {
	Count  int     `json:"count"`
	Min    float64 `json:"min"`
	Median float64 `json:"median"`
	Max    float64 `json:"max"`
	First  float64 `json:"first"`
	Last   float64 `json:"last"`
}

// downsample keeps at most maxN samples, evenly spaced, always including the
// first and last. Picking real samples keeps counters consistent.
func downsample(ss []sample, maxN int) []sample {
	if len(ss) <= maxN || maxN < 2 {
		return ss
	}
	out := make([]sample, maxN)
	for i := range out {
		out[i] = ss[i*(len(ss)-1)/(maxN-1)]
	}
	return out
}

// summarize returns per-field statistics over samples in time order.
// Fields with no values are absent.
func summarize(ss []sample) map[string]stats {
	out := map[string]stats{}
	for _, f := range historyFields {
		var vals []float64
		for _, s := range ss {
			if v, ok := s.values[f]; ok {
				vals = append(vals, v)
			}
		}
		if len(vals) > 0 {
			out[f] = statsOf(vals)
		}
	}
	return out
}

func statsOf(vals []float64) stats {
	st := stats{Count: len(vals), First: vals[0], Last: vals[len(vals)-1]}
	sorted := slices.Clone(vals)
	slices.Sort(sorted)
	st.Min, st.Max = sorted[0], sorted[len(sorted)-1]
	mid := len(sorted) / 2
	st.Median = sorted[mid]
	if len(sorted)%2 == 0 {
		st.Median = (sorted[mid-1] + sorted[mid]) / 2
	}
	return st
}

// --- repeater_history --------------------------------------------------------

type historyIn struct {
	Key       string `json:"key" jsonschema:"repeater public key, or a unique prefix of at least 6 hex characters"`
	Since     string `json:"since,omitempty" jsonschema:"window start: RFC 3339 or relative such as -6h or -7d (default -24h)"`
	Until     string `json:"until,omitempty" jsonschema:"window end: RFC 3339 or relative (default now)"`
	MaxPoints int    `json:"max_points,omitempty" jsonschema:"most points returned, evenly spaced (default 60, max 500)"`
	Summary   bool   `json:"summary,omitempty" jsonschema:"return per-field count, min, median, max, first and last instead of points"`
}

type historyOut struct {
	Key     string           `json:"key"`
	From    string           `json:"from"`
	To      string           `json:"to"`
	Samples int              `json:"samples"`
	Points  []map[string]any `json:"points,omitempty"`
	Fields  map[string]stats `json:"fields,omitempty"`
}

func (h *handler) repeaterHistory(ctx context.Context, _ *mcp.CallToolRequest, in historyIn) (*mcp.CallToolResult, any, error) {
	from, to, err := h.window(in.Since, in.Until)
	if err != nil {
		return nil, nil, err
	}
	key, err := h.resolveKey(ctx, in.Key)
	if err != nil {
		return nil, nil, err
	}
	ss, err := h.fetchSamples(ctx, key, from, to)
	if err != nil {
		return nil, nil, err
	}
	out := historyOut{Key: key, From: from.Format(time.RFC3339), To: to.Format(time.RFC3339), Samples: len(ss)}
	if in.Summary {
		out.Fields = summarize(ss)
	} else {
		out.Points = points(downsample(ss, clampLimit(in.MaxPoints, 60, 500)))
	}
	return jsonResult(out)
}

func (h *handler) window(since, until string) (time.Time, time.Time, error) {
	now := h.now().UTC()
	from, err := timeArg(since, now.Add(-24*time.Hour), now)
	if err != nil {
		return from, now, err
	}
	to, err := timeArg(until, now, now)
	if err == nil && !to.After(from) {
		err = errors.New("until must be after since")
	}
	return from, to, err
}

// fetchSamples returns the repeater's status samples in [from, to], oldest
// first.
func (h *handler) fetchSamples(ctx context.Context, key string, from, to time.Time) ([]sample, error) {
	q := url.Values{"kind": {"status"}, "since": {strconv.FormatInt(from.UnixMilli(), 10)}, "limit": {strconv.Itoa(historyFetchLimit)}}
	var pts []telemetryPoint
	if err := h.api.get(ctx, "/contacts/"+key+"/history", q, &pts); err != nil {
		return nil, err
	}
	var ss []sample
	for _, p := range pts {
		if p.TS <= to.UnixMilli() {
			ss = append(ss, sample{ts: p.TS, values: statusValues(p.Data)})
		}
	}
	sort.Slice(ss, func(i, j int) bool { return ss[i].ts < ss[j].ts })
	return ss, nil
}

func statusValues(data json.RawMessage) map[string]float64 {
	var all map[string]any
	_ = json.Unmarshal(data, &all) // a malformed sample just has no values
	vals := map[string]float64{}
	for _, f := range historyFields {
		if v, ok := all[f].(float64); ok {
			vals[f] = v
		}
	}
	return vals
}

func points(ss []sample) []map[string]any {
	out := make([]map[string]any, len(ss))
	for i, s := range ss {
		p := map[string]any{"ts": formatMillis(s.ts)}
		for k, v := range s.values {
			p[k] = v
		}
		out[i] = p
	}
	return out
}
