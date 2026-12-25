// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package mcpserver

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"strconv"
	"strings"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/vavallee/hoplight/internal/meshcore/packet"
)

func (h *handler) addReadTools(s *mcp.Server) {
	mcp.AddTool(s, &mcp.Tool{Name: "radio_status", Annotations: readOnly("Radio status"),
		Description: "Companion radio connection state, device and self info, and its latest stats sample (noise floor, airtime, counters)."}, h.radioStatus)
	mcp.AddTool(s, &mcp.Tool{Name: "list_contacts", Annotations: readOnly("List contacts"),
		Description: "Contacts HopLight knows, most recently heard first: key prefix, name, type and last heard time."}, h.listContacts)
	mcp.AddTool(s, &mcp.Tool{Name: "repeater_status", Annotations: readOnly("Repeater status"),
		Description: "The latest stored status sample of a repeater (battery, noise floor, packet counters, uptime). Reads HopLight's store; sends nothing."}, h.repeaterStatus)
	mcp.AddTool(s, &mcp.Tool{Name: "repeater_history", Annotations: readOnly("Repeater history"),
		Description: "Stored status samples of a repeater over a time window (noise_floor, packets_recv, recv_errors, flood_dups, uptime_secs, battery_mv), downsampled to max_points, or with summary=true per-field min, median, max, first and last."}, h.repeaterHistory)
	mcp.AddTool(s, &mcp.Tool{Name: "recent_packets", Annotations: readOnly("Recent packets"),
		Description: "Packets the companion captured, newest first, without raw bytes."}, h.recentPackets)
	mcp.AddTool(s, &mcp.Tool{Name: "list_diag_runs", Annotations: readOnly("List diagnostic runs"),
		Description: "Link tests and repeated traces, newest first, without their results."}, h.listDiagRuns)
	mcp.AddTool(s, &mcp.Tool{Name: "get_diag_run", Annotations: readOnly("Diagnostic run"),
		Description: "One diagnostic run with its summary (trace SNR statistics, status and neighbour changes). detail=true adds every trace attempt, CLI reply and the log."}, h.getDiagRun)
	mcp.AddTool(s, &mcp.Tool{Name: "repeater_neighbours", Annotations: readOnly("Repeater neighbours"),
		Description: "The latest stored neighbour table of a repeater: neighbour key prefix, SNR and how long ago it was heard. Reads HopLight's store; sends nothing."}, h.repeaterNeighbours)
}

// --- radio_status ------------------------------------------------------------

func (h *handler) radioStatus(ctx context.Context, _ *mcp.CallToolRequest, _ struct{}) (*mcp.CallToolResult, any, error) {
	var v map[string]any
	if err := h.api.get(ctx, "/radio", nil, &v); err != nil {
		return nil, nil, err
	}
	delete(v, "decode_limits") // a constant table, the current one is decode_limit_db
	return jsonResult(v)
}

// --- list_contacts -----------------------------------------------------------

var contactTypes = map[string]int{"chat": 1, "companion": 1, "repeater": 2, "room": 3, "sensor": 4}

type listContactsIn struct {
	Type       string `json:"type,omitempty" jsonschema:"contact type: repeater, chat (companion), room or sensor"`
	Name       string `json:"name,omitempty" jsonschema:"part of the name, or a key prefix"`
	SeenWithin string `json:"seen_within,omitempty" jsonschema:"only contacts heard within this long, e.g. 24h or 7d"`
	Limit      int    `json:"limit,omitempty" jsonschema:"maximum contacts (default 50, max 500)"`
}

type contactOut struct {
	Key       string `json:"key"`
	Name      string `json:"name"`
	Type      string `json:"type"`
	LastHeard string `json:"last_heard,omitempty"`
}

func (h *handler) listContacts(ctx context.Context, _ *mcp.CallToolRequest, in listContactsIn) (*mcp.CallToolResult, any, error) {
	q, err := contactQuery(in)
	if err != nil {
		return nil, nil, err
	}
	var cs []contactRow
	if err := h.api.get(ctx, "/contacts", q, &cs); err != nil {
		return nil, nil, err
	}
	out := make([]contactOut, len(cs))
	for i, c := range cs {
		out[i] = contactOut{Key: shortKey(c.PublicKey), Name: c.Name, Type: c.TypeName, LastHeard: formatSecs(c.LastSeen)}
	}
	return jsonResult(out)
}

func contactQuery(in listContactsIn) (url.Values, error) {
	q := url.Values{"limit": {strconv.Itoa(clampLimit(in.Limit, 50, 500))}}
	if in.Type != "" {
		t, ok := contactTypes[strings.ToLower(in.Type)]
		if !ok {
			return nil, fmt.Errorf("type %q: use repeater, chat, room or sensor", in.Type)
		}
		q.Set("type", strconv.Itoa(t))
	}
	if in.Name != "" {
		q.Set("q", in.Name)
	}
	if in.SeenWithin != "" {
		d, err := parseAgo(strings.TrimPrefix(in.SeenWithin, "-"))
		if err != nil {
			return nil, fmt.Errorf("seen_within %q: use a duration such as 24h or 7d", in.SeenWithin)
		}
		q.Set("seen_within", d.String())
	}
	return q, nil
}

// --- repeater_status ---------------------------------------------------------

type keyIn struct {
	Key string `json:"key" jsonschema:"repeater public key, or a unique prefix of at least 6 hex characters"`
}

// telemetryPoint is one stored sample from /contacts/{key}/history.
type telemetryPoint struct {
	TS   int64           `json:"ts"` // Unix ms
	Data json.RawMessage `json:"data"`
}

func (h *handler) repeaterStatus(ctx context.Context, _ *mcp.CallToolRequest, in keyIn) (*mcp.CallToolResult, any, error) {
	key, err := h.resolveKey(ctx, in.Key)
	if err != nil {
		return nil, nil, err
	}
	var pts []telemetryPoint
	q := url.Values{"kind": {"status"}, "limit": {"1"}}
	if err := h.api.get(ctx, "/contacts/"+key+"/history", q, &pts); err != nil {
		return nil, nil, err
	}
	if len(pts) == 0 {
		return jsonResult(map[string]string{"key": key, "message": "no stored status sample for this repeater"})
	}
	return jsonResult(map[string]any{"key": key, "ts": formatMillis(pts[0].TS), "status": pts[0].Data})
}

// --- recent_packets ----------------------------------------------------------

type recentPacketsIn struct {
	Since string   `json:"since,omitempty" jsonschema:"only packets received after this: RFC 3339 or relative such as -1h"`
	Types []string `json:"types,omitempty" jsonschema:"payload types to keep, by name (ADVERT, TRACE, TXT_MSG, GRP_TXT, ACK, PATH, REQ, RESPONSE, ...) or number"`
	Limit int      `json:"limit,omitempty" jsonschema:"maximum packets (default 50, max 500)"`
}

type packetRow struct {
	ID          int64    `json:"id"`
	ReceivedAt  int64    `json:"received_at"`
	SNR         *float64 `json:"snr"`
	RSSI        *int     `json:"rssi"`
	Hash        string   `json:"hash"`
	RouteType   int      `json:"route_type"`
	PayloadType int      `json:"payload_type"`
	Path        string   `json:"path"`
	Summary     string   `json:"summary"`
	Duplicate   bool     `json:"duplicate"`
	Origin      string   `json:"origin"`
}

type packetOut struct {
	ID         int64    `json:"id"`
	ReceivedAt string   `json:"received_at"`
	Type       string   `json:"type"`
	Route      string   `json:"route"`
	SNR        *float64 `json:"snr,omitempty"`
	RSSI       *int     `json:"rssi,omitempty"`
	Hash       string   `json:"hash"`
	Path       string   `json:"path,omitempty"`
	Origin     string   `json:"origin,omitempty"`
	Summary    string   `json:"summary,omitempty"`
	Duplicate  bool     `json:"duplicate,omitempty"`
}

func (h *handler) recentPackets(ctx context.Context, _ *mcp.CallToolRequest, in recentPacketsIn) (*mcp.CallToolResult, any, error) {
	q, err := h.packetQuery(in)
	if err != nil {
		return nil, nil, err
	}
	var ps []packetRow
	if err := h.api.get(ctx, "/packets", q, &ps); err != nil {
		return nil, nil, err
	}
	out := make([]packetOut, len(ps))
	for i, p := range ps {
		out[i] = packetOut{ID: p.ID, ReceivedAt: formatMillis(p.ReceivedAt), Type: packet.TypeName(p.PayloadType), Route: packet.RouteName(p.RouteType),
			SNR: p.SNR, RSSI: p.RSSI, Hash: p.Hash, Path: p.Path, Origin: p.Origin, Summary: p.Summary, Duplicate: p.Duplicate}
	}
	return jsonResult(out)
}

func (h *handler) packetQuery(in recentPacketsIn) (url.Values, error) {
	q := url.Values{"limit": {strconv.Itoa(clampLimit(in.Limit, 50, 500))}}
	if in.Since != "" {
		t, err := parseTime(in.Since, h.now())
		if err != nil {
			return nil, err
		}
		q.Set("since", strconv.FormatInt(t.UnixMilli(), 10))
	}
	if len(in.Types) > 0 {
		types, err := packetTypes(in.Types)
		if err != nil {
			return nil, err
		}
		q.Set("type", types)
	}
	return q, nil
}

// packetTypes maps payload type names or numbers to the API's comma list.
func packetTypes(names []string) (string, error) {
	nums := make([]string, len(names))
	for i, n := range names {
		t, ok := packetType(strings.ToUpper(strings.TrimSpace(n)))
		if !ok {
			return "", fmt.Errorf("unknown packet type %q", n)
		}
		nums[i] = strconv.Itoa(t)
	}
	return strings.Join(nums, ","), nil
}

func packetType(name string) (int, bool) {
	if n, err := strconv.Atoi(name); err == nil {
		return n, n >= 0 && n <= 0x0F
	}
	for t := 0; t <= 0x0F; t++ {
		if name != "UNKNOWN" && packet.TypeName(t) == name {
			return t, true
		}
	}
	return 0, false
}

// --- list_diag_runs / get_diag_run -------------------------------------------

type listRunsIn struct {
	Repeater string `json:"repeater,omitempty" jsonschema:"only runs for this repeater: public key or unique prefix"`
	Limit    int    `json:"limit,omitempty" jsonschema:"maximum runs (default 20, max 200)"`
}

type diagRun struct {
	ID         int64           `json:"id"`
	Kind       string          `json:"kind"`
	Status     string          `json:"status"`
	Params     json.RawMessage `json:"params"`
	Result     map[string]any  `json:"result"`
	StartedAt  int64           `json:"started_at"`
	FinishedAt int64           `json:"finished_at"`
}

type runOut struct {
	ID         int64           `json:"id"`
	Kind       string          `json:"kind"`
	Status     string          `json:"status"`
	Params     json.RawMessage `json:"params,omitempty"`
	StartedAt  string          `json:"started_at"`
	FinishedAt string          `json:"finished_at,omitempty"`
	Result     map[string]any  `json:"result,omitempty"`
}

func (r diagRun) out() runOut {
	return runOut{ID: r.ID, Kind: r.Kind, Status: r.Status, Params: r.Params, StartedAt: formatMillis(r.StartedAt), FinishedAt: formatMillis(r.FinishedAt)}
}

func (h *handler) listDiagRuns(ctx context.Context, _ *mcp.CallToolRequest, in listRunsIn) (*mcp.CallToolResult, any, error) {
	q := url.Values{"limit": {strconv.Itoa(clampLimit(in.Limit, 20, 200))}}
	if in.Repeater != "" {
		key, err := h.resolveKey(ctx, in.Repeater)
		if err != nil {
			return nil, nil, err
		}
		q.Set("repeater", key)
	}
	var runs []diagRun
	if err := h.api.get(ctx, "/diag/runs", q, &runs); err != nil {
		return nil, nil, err
	}
	out := make([]runOut, len(runs))
	for i, r := range runs {
		out[i] = r.out()
	}
	return jsonResult(out)
}

type getRunIn struct {
	ID     int64 `json:"id" jsonschema:"run id from list_diag_runs or start_link_test"`
	Detail bool  `json:"detail,omitempty" jsonschema:"include every trace attempt, CLI reply, status snapshot and the log"`
}

// bulkyResultKeys are left out of a run unless detail is asked for; the
// summary, status_delta and neighbors_change carry their gist.
var bulkyResultKeys = []string{"log", "trace_a", "trace_b", "attempts", "cli", "clock_sync",
	"status_before", "status_after", "neighbors_before", "neighbors_after"}

func (h *handler) getDiagRun(ctx context.Context, _ *mcp.CallToolRequest, in getRunIn) (*mcp.CallToolResult, any, error) {
	var r diagRun
	if err := h.api.get(ctx, "/diag/runs/"+strconv.FormatInt(in.ID, 10), nil, &r); err != nil {
		return nil, nil, err
	}
	if !in.Detail {
		for _, k := range bulkyResultKeys {
			delete(r.Result, k)
		}
	}
	o := r.out()
	o.Result = r.Result
	return jsonResult(o)
}

// --- repeater_neighbours -----------------------------------------------------

type neighboursIn struct {
	Key   string `json:"key" jsonschema:"repeater public key, or a unique prefix of at least 6 hex characters"`
	Limit int    `json:"limit,omitempty" jsonschema:"maximum neighbours (default 100, max 500)"`
}

type neighbourRow struct {
	Neighbor     string   `json:"neighbor"`
	SNR          *float64 `json:"snr"`
	HeardSecsAgo *int64   `json:"heard_secs_ago"`
	TS           int64    `json:"ts"`
}

type neighbourOut struct {
	Prefix       string   `json:"prefix"`
	SNR          *float64 `json:"snr,omitempty"`
	HeardSecsAgo *int64   `json:"heard_secs_ago,omitempty"`
}

func (h *handler) repeaterNeighbours(ctx context.Context, _ *mcp.CallToolRequest, in neighboursIn) (*mcp.CallToolResult, any, error) {
	key, err := h.resolveKey(ctx, in.Key)
	if err != nil {
		return nil, nil, err
	}
	var ns []neighbourRow
	if err := h.api.get(ctx, "/contacts/"+key+"/neighbours", nil, &ns); err != nil {
		return nil, nil, err
	}
	ns = ns[:min(len(ns), clampLimit(in.Limit, 100, 500))]
	out := struct {
		Key        string         `json:"key"`
		Snapshot   string         `json:"snapshot,omitempty"`
		Neighbours []neighbourOut `json:"neighbours"`
	}{Key: key, Neighbours: make([]neighbourOut, len(ns))}
	for i, n := range ns {
		out.Neighbours[i] = neighbourOut{Prefix: n.Neighbor, SNR: n.SNR, HeardSecsAgo: n.HeardSecsAgo}
		out.Snapshot = formatMillis(n.TS)
	}
	return jsonResult(out)
}
