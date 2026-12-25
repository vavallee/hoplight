// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func env(vals map[string]string) func(string) string {
	return func(k string) string { return vals[k] }
}

func TestMCPConfigTokenFromEnv(t *testing.T) {
	cfg, err := mcpConfig([]string{"--url", "https://hoplight.example.com"}, env(map[string]string{"HOPLIGHT_TOKEN": "hl_fromenv\n"}))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.BaseURL != "https://hoplight.example.com" || cfg.Token != "hl_fromenv" {
		t.Errorf("cfg = %+v", cfg)
	}
}

func TestMCPConfigTokenFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "token")
	if err := os.WriteFile(path, []byte("hl_fromfile\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	cfg, err := mcpConfig([]string{"--url", "https://hoplight.example.com", "--token-file", path}, env(map[string]string{"HOPLIGHT_TOKEN": "hl_fromenv"}))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Token != "hl_fromfile" {
		t.Errorf("token = %q, want the file's", cfg.Token)
	}
}

func TestMCPConfigErrors(t *testing.T) {
	cases := map[string][]string{
		"no url":       {},
		"no token":     {"--url", "https://hoplight.example.com"},
		"missing file": {"--url", "https://hoplight.example.com", "--token-file", "/nonexistent/token"},
		"token flag":   {"--url", "https://hoplight.example.com", "--token", "hl_x"},
	}
	for name, args := range cases {
		_, err := mcpConfig(args, env(nil))
		if err == nil {
			t.Errorf("%s: accepted", name)
			continue
		}
		if strings.Contains(err.Error(), "hl_x") {
			t.Errorf("%s: error repeats the token: %v", name, err)
		}
	}
}
