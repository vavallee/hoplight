// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"os"
	"os/signal"
	"strings"
	"syscall"

	"github.com/modelcontextprotocol/go-sdk/mcp"

	"github.com/vavallee/hoplight/internal/mcpserver"
)

// runMCP serves the MCP tools on standard input and output.
func runMCP(args []string) error {
	cfg, err := mcpConfig(args, os.Getenv)
	if err != nil {
		return err
	}
	srv, err := mcpserver.New(cfg)
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	return srv.Run(ctx, &mcp.StdioTransport{})
}

// mcpConfig reads --url and the API token: --token-file if given, else
// HOPLIGHT_TOKEN. There is no token flag, so the token never shows in the
// process list.
func mcpConfig(args []string, getenv func(string) string) (mcpserver.Config, error) {
	fs := flag.NewFlagSet("mcp", flag.ContinueOnError)
	baseURL := fs.String("url", "", "HopLight base URL, e.g. https://hoplight.example.com")
	tokenFile := fs.String("token-file", "", "file holding the API token (default: HOPLIGHT_TOKEN)")
	if err := fs.Parse(args); err != nil {
		return mcpserver.Config{}, err
	}
	if *baseURL == "" {
		return mcpserver.Config{}, errors.New("usage: hoplight mcp --url <base> [--token-file <path>]  (token from HOPLIGHT_TOKEN otherwise)")
	}
	token := getenv("HOPLIGHT_TOKEN")
	if *tokenFile != "" {
		b, err := os.ReadFile(*tokenFile)
		if err != nil {
			return mcpserver.Config{}, fmt.Errorf("token file: %w", err)
		}
		token = string(b)
	}
	token = strings.TrimSpace(token)
	if token == "" {
		return mcpserver.Config{}, errors.New("no API token: set HOPLIGHT_TOKEN or pass --token-file")
	}
	return mcpserver.Config{BaseURL: *baseURL, Token: token, Version: version}, nil
}
