// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package mcpserver

import (
	"context"
	"encoding/hex"
	"fmt"
	"net/url"
	"strings"
)

const (
	fullKeyLen   = 64
	minPrefixLen = 6
	shownKeyLen  = 12
)

// contactRow is the part of an API contact the tools use.
type contactRow struct {
	PublicKey string `json:"public_key"`
	Name      string `json:"name"`
	TypeName  string `json:"type_name"`
	LastSeen  int64  `json:"last_seen"` // Unix seconds
}

func isHex(s string) bool {
	if len(s)%2 == 1 {
		s += "0"
	}
	_, err := hex.DecodeString(s)
	return err == nil
}

// resolveKey turns a full public key or a unique prefix of one into the
// full key, asking the API for contacts when it is a prefix.
func (h *handler) resolveKey(ctx context.Context, key string) (string, error) {
	k := strings.ToLower(strings.TrimSpace(key))
	if !isHex(k) || len(k) < minPrefixLen || len(k) > fullKeyLen {
		return "", fmt.Errorf("key %q must be a public key or a prefix of at least %d hex characters", key, minPrefixLen)
	}
	if len(k) == fullKeyLen {
		return k, nil
	}
	var cs []contactRow
	if err := h.api.get(ctx, "/contacts", url.Values{"q": {k}, "limit": {"50"}}, &cs); err != nil {
		return "", err
	}
	return pickPrefix(k, cs)
}

func pickPrefix(prefix string, cs []contactRow) (string, error) {
	var matches []contactRow
	for _, c := range cs {
		if strings.HasPrefix(c.PublicKey, prefix) {
			matches = append(matches, c)
		}
	}
	switch len(matches) {
	case 0:
		return "", fmt.Errorf("no contact has a key starting with %s", prefix)
	case 1:
		return matches[0].PublicKey, nil
	}
	names := make([]string, len(matches))
	for i, c := range matches {
		names[i] = fmt.Sprintf("%s (%s)", shortKey(c.PublicKey), c.Name)
	}
	return "", fmt.Errorf("key prefix %s is ambiguous; it matches %s. Use a longer prefix", prefix, strings.Join(names, ", "))
}

// shortKey is the key prefix shown in lists.
func shortKey(k string) string {
	return k[:min(len(k), shownKeyLen)]
}
