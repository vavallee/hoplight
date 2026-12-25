// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package mcpserver

import (
	"errors"
	"fmt"
	"strings"
)

// secretWords mark repeater CLI commands that set or reveal credentials or
// keys. They are refused outright.
var secretWords = []string{"password", "passwd", "secret", "prv", "private"}

// readCommands run freely; prefixes end in a space or hyphen.
var (
	readExact    = map[string]bool{"ver": true, "clock": true, "neighbors": true, "board": true}
	readPrefixes = []string{"get ", "stats-"}
)

// checkCLI decides whether a repeater CLI command may be sent. Read
// commands pass; commands touching credentials never pass; anything else
// (reboot, erase, set, ...) needs confirm.
func checkCLI(command string, confirm bool) error {
	cmd := strings.Join(strings.Fields(strings.ToLower(command)), " ")
	if cmd == "" {
		return errors.New("command is empty")
	}
	for _, w := range secretWords {
		if strings.Contains(cmd, w) {
			return fmt.Errorf("refused: %q sets or reveals a credential or key; HopLight MCP never sends such commands", command)
		}
	}
	if isReadCommand(cmd) || confirm {
		return nil
	}
	return fmt.Errorf("refused: %q is not a read-only command (read-only: get ..., ver, clock, neighbors, board, stats-...); pass confirm: true to send it", command)
}

func isReadCommand(cmd string) bool {
	if readExact[cmd] {
		return true
	}
	for _, p := range readPrefixes {
		if strings.HasPrefix(cmd, p) && len(cmd) > len(p) {
			return true
		}
	}
	return false
}
