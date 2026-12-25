// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package mcpserver

import (
	"context"
	"fmt"
	"strings"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func (h *handler) addTransmitTools(s *mcp.Server) {
	mcp.AddTool(s, &mcp.Tool{Name: "trace_path", Annotations: transmits("Trace a path", false),
		Description: "Send a trace along hops (hex path hashes, all the same size, e.g. [\"a1\",\"b2\",\"a1\"] out and back) and return the SNR at each hop. Transmits; at most one transmitting call per 30 s."}, h.tracePath)
	mcp.AddTool(s, &mcp.Tool{Name: "repeater_cli", Annotations: transmits("Repeater CLI command", true),
		Description: "Run a CLI command on a repeater HopLight is logged in to. Read commands (get ..., ver, clock, neighbors, board, stats-...) run directly; any other command needs confirm: true; commands that set or reveal passwords or keys are always refused. Transmits; at most one transmitting call per 30 s."}, h.repeaterCLI)
	mcp.AddTool(s, &mcp.Tool{Name: "repeater_clock_sync", Annotations: transmits("Sync repeater clock", false),
		Description: "Set a repeater's clock from the companion's (CLI \"clock sync\"). Transmits; at most one transmitting call per 30 s."}, h.repeaterClockSync)
	mcp.AddTool(s, &mcp.Tool{Name: "start_link_test", Annotations: transmits("Start a link test", false),
		Description: "Start a repeater link test: status before and after, traces companion -> repeater -> companion (A) and, with target, repeater -> target -> repeater (B). Runs in the background on HopLight with its own spacing; poll get_diag_run. Transmits; at most one transmitting call per 30 s."}, h.startLinkTest)
}

// transmit POSTs a request that makes the radio transmit, under the
// process-wide throttle. A request HopLight refused sent nothing, so it does
// not use up the slot.
func (h *handler) transmit(ctx context.Context, path string, body, out any) error {
	release, err := h.tx.acquire()
	if err != nil {
		return err
	}
	err = h.api.post(ctx, path, body, out)
	if refused(err) {
		release()
	}
	return err
}

// --- trace_path --------------------------------------------------------------

type traceIn struct {
	Hops   []string `json:"hops" jsonschema:"path hashes to visit in order, hex, all 1, 2, 4 or 8 bytes"`
	Target string   `json:"target,omitempty" jsonschema:"hex key or hash of the node the trace measures; stored with the trace"`
}

type traceBody struct {
	Hops     []string `json:"hops"`
	HashSize int      `json:"hash_size"`
	Target   string   `json:"target,omitempty"`
}

func (h *handler) tracePath(ctx context.Context, _ *mcp.CallToolRequest, in traceIn) (*mcp.CallToolResult, any, error) {
	body, err := traceRequest(in)
	if err != nil {
		return nil, nil, err
	}
	var res map[string]any
	if err := h.transmit(ctx, "/diag/trace", body, &res); err != nil {
		return nil, nil, err
	}
	return jsonResult(res)
}

func traceRequest(in traceIn) (traceBody, error) {
	if len(in.Hops) == 0 {
		return traceBody{}, fmt.Errorf("hops must name at least one path hash")
	}
	hops := make([]string, len(in.Hops))
	for i, hop := range in.Hops {
		hops[i] = strings.ToLower(strings.TrimSpace(hop))
		if !isHex(hops[i]) || len(hops[i]) != len(hops[0]) {
			return traceBody{}, fmt.Errorf("hop %q: every hop must be hex of the same length", hop)
		}
	}
	size := len(hops[0]) / 2
	if len(hops[0])%2 != 0 || (size != 1 && size != 2 && size != 4 && size != 8) {
		return traceBody{}, fmt.Errorf("hops must be 1, 2, 4 or 8 bytes (2, 4, 8 or 16 hex characters)")
	}
	target := strings.ToLower(strings.TrimSpace(in.Target))
	if target != "" && !isHex(target) {
		return traceBody{}, fmt.Errorf("target %q must be hex", in.Target)
	}
	return traceBody{Hops: hops, HashSize: size, Target: target}, nil
}

// --- repeater_cli / repeater_clock_sync --------------------------------------

type cliIn struct {
	Key     string `json:"key" jsonschema:"repeater public key, or a unique prefix of at least 6 hex characters"`
	Command string `json:"command" jsonschema:"CLI command, e.g. ver, get radio, neighbors"`
	Confirm bool   `json:"confirm,omitempty" jsonschema:"required for any command that is not read-only (set, reboot, erase, ...)"`
}

func (h *handler) repeaterCLI(ctx context.Context, _ *mcp.CallToolRequest, in cliIn) (*mcp.CallToolResult, any, error) {
	if err := checkCLI(in.Command, in.Confirm); err != nil {
		return nil, nil, err
	}
	return h.runCLI(ctx, in.Key, strings.TrimSpace(in.Command))
}

func (h *handler) repeaterClockSync(ctx context.Context, _ *mcp.CallToolRequest, in keyIn) (*mcp.CallToolResult, any, error) {
	return h.runCLI(ctx, in.Key, "clock sync")
}

func (h *handler) runCLI(ctx context.Context, keyArg, command string) (*mcp.CallToolResult, any, error) {
	key, err := h.resolveKey(ctx, keyArg)
	if err != nil {
		return nil, nil, err
	}
	var res struct {
		Reply string `json:"reply"`
	}
	if err := h.transmit(ctx, "/contacts/"+key+"/cli", map[string]string{"command": command}, &res); err != nil {
		return nil, nil, err
	}
	return jsonResult(map[string]string{"key": key, "command": command, "reply": res.Reply})
}

// --- start_link_test ---------------------------------------------------------

type linkTestIn struct {
	Repeater    string `json:"repeater" jsonschema:"repeater under test: public key or unique prefix"`
	Target      string `json:"target,omitempty" jsonschema:"neighbouring repeater's key or hex prefix for trace B; empty skips trace B"`
	TracesA     int    `json:"traces_a,omitempty" jsonschema:"traces companion -> repeater -> companion (HopLight default 3)"`
	TracesB     int    `json:"traces_b,omitempty" jsonschema:"traces repeater -> target -> repeater (HopLight default 10)"`
	SpacingSecs int    `json:"spacing_secs,omitempty" jsonschema:"seconds between traces (HopLight enforces its own minimum)"`
	CLI         bool   `json:"cli,omitempty" jsonschema:"also run read-only CLI commands on the repeater (needs the repeater:admin scope)"`
	ClockSync   bool   `json:"clock_sync,omitempty" jsonschema:"also sync the repeater's clock first (needs repeater:admin)"`
	Login       bool   `json:"login,omitempty" jsonschema:"log in with the saved repeater password first (needs repeater:admin)"`
}

type linkTestBody struct {
	Repeater    string `json:"repeater"`
	Target      string `json:"target,omitempty"`
	TracesA     int    `json:"traces_a,omitempty"`
	TracesB     int    `json:"traces_b,omitempty"`
	SpacingSecs int    `json:"spacing_secs,omitempty"`
	SkipCLI     bool   `json:"skip_cli"`
	NoClockSync bool   `json:"no_clock_sync"`
	Login       bool   `json:"login"`
}

func (h *handler) startLinkTest(ctx context.Context, _ *mcp.CallToolRequest, in linkTestIn) (*mcp.CallToolResult, any, error) {
	target := strings.ToLower(strings.TrimSpace(in.Target))
	if target != "" && (!isHex(target) || len(target)%2 != 0) {
		return nil, nil, fmt.Errorf("target %q must be a hex key or prefix of even length", in.Target)
	}
	key, err := h.resolveKey(ctx, in.Repeater)
	if err != nil {
		return nil, nil, err
	}
	body := linkTestBody{Repeater: key, Target: target, TracesA: in.TracesA, TracesB: in.TracesB, SpacingSecs: in.SpacingSecs,
		SkipCLI: !in.CLI, NoClockSync: !in.ClockSync, Login: in.Login}
	var res struct {
		ID int64 `json:"id"`
	}
	if err := h.transmit(ctx, "/diag/link-test", body, &res); err != nil {
		return nil, nil, err
	}
	return jsonResult(map[string]any{"id": res.ID, "message": "link test started; poll get_diag_run with this id for progress and the summary"})
}
