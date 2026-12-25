// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package mcpserver

import "strings"

// secretKeys are substrings of JSON field names that are dropped from every
// API response before a tool sees it.
var secretKeys = []string{"password", "secret", "token", "private_key", "prv_key"}

// redact removes secret-looking fields from decoded JSON, recursively.
func redact(v any) any {
	switch x := v.(type) {
	case map[string]any:
		for k, val := range x {
			if isSecretKey(k) {
				delete(x, k)
				continue
			}
			x[k] = redact(val)
		}
	case []any:
		for i, val := range x {
			x[i] = redact(val)
		}
	}
	return v
}

func isSecretKey(k string) bool {
	k = strings.ToLower(k)
	for _, s := range secretKeys {
		if strings.Contains(k, s) {
			return true
		}
	}
	return false
}
