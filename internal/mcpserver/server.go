// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

// Package mcpserver is a Model Context Protocol server over HopLight's REST
// API. It holds no database or radio: every tool is an API call made with
// the caller's token, so the token's scopes decide what the tools may do.
package mcpserver

import (
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// TransmitGap is the minimum time between transmit-causing tool calls.
const TransmitGap = 30 * time.Second

// Config configures the server.
type Config struct {
	// BaseURL is HopLight's address, e.g. https://hoplight.example.com.
	BaseURL string
	// Token is a HopLight API token (hl_...).
	Token string
	// Version is reported to MCP clients.
	Version string
	// HTTPClient and Now are for tests; nil means the defaults.
	HTTPClient *http.Client
	Now        func() time.Time
}

// handler carries what tool handlers share.
type handler struct {
	api *apiClient
	now func() time.Time
	tx  *throttle
}

// New builds the MCP server with every tool registered.
func New(cfg Config) (*mcp.Server, error) {
	if cfg.BaseURL == "" {
		return nil, errors.New("HopLight URL is required")
	}
	api, err := newAPIClient(cfg.BaseURL, cfg.Token, cfg.HTTPClient)
	if err != nil {
		return nil, err
	}
	now := cfg.Now
	if now == nil {
		now = time.Now
	}
	h := &handler{api: api, now: now, tx: newThrottle(TransmitGap, now)}
	s := mcp.NewServer(&mcp.Implementation{Name: "hoplight", Version: cfg.Version}, nil)
	h.addReadTools(s)
	h.addTransmitTools(s)
	return s, nil
}

// jsonResult renders v as compact JSON text.
func jsonResult(v any) (*mcp.CallToolResult, any, error) {
	b, err := json.Marshal(v)
	if err != nil {
		return nil, nil, err
	}
	return &mcp.CallToolResult{Content: []mcp.Content{&mcp.TextContent{Text: string(b)}}}, nil, nil
}

// clampLimit applies a default to zero and caps the result.
func clampLimit(n, def, maxN int) int {
	if n <= 0 {
		return def
	}
	return min(n, maxN)
}

func readOnly(title string) *mcp.ToolAnnotations {
	return &mcp.ToolAnnotations{Title: title, ReadOnlyHint: true}
}

func transmits(title string, destructive bool) *mcp.ToolAnnotations {
	open := true
	return &mcp.ToolAnnotations{Title: title, DestructiveHint: &destructive, OpenWorldHint: &open}
}
