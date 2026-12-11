// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package fanout

import (
	"encoding/json"
	"errors"
	"net/url"
	"regexp"
	"strconv"
	"strings"
)

// Redacted stands in for a stored secret in configs returned by the API.
const Redacted = "********"

var secretFields = []string{"secret", "password"}

// RedactConfig removes secrets from an integration config: secret fields,
// Apprise target URLs, credentials in a broker URL, and the path and query of
// a webhook or Apprise URL, which is where those services put their keys.
func RedactConfig(cfg json.RawMessage) json.RawMessage {
	var m map[string]any
	if json.Unmarshal(cfg, &m) != nil {
		return cfg
	}
	for _, f := range secretFields {
		if v, ok := m[f].(string); ok && v != "" {
			m[f] = Redacted
		}
	}
	if v, ok := m["url"].(string); ok {
		m["url"] = redactURL(v, true)
	}
	if v, ok := m["broker"].(string); ok {
		m["broker"] = redactURL(v, false)
	}
	if list, ok := m["urls"].([]any); ok {
		for i, v := range list {
			if s, ok := v.(string); ok {
				list[i] = redactTarget(s, i)
			}
		}
	}
	b, err := json.Marshal(m)
	if err != nil {
		return cfg
	}
	return b
}

// redactURL hides a URL's password and, with path, everything after the host.
// A URL with nothing to hide is returned unchanged.
func redactURL(raw string, path bool) string {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" {
		return Redacted
	}
	_, hasPassword := u.User.Password()
	hasPath := path && ((u.Path != "" && u.Path != "/") || u.RawQuery != "")
	if !hasPassword && !hasPath {
		return raw
	}
	out := u.Scheme + "://"
	if u.User != nil {
		out += url.User(u.User.Username()).String()
		if hasPassword {
			out += ":" + Redacted
		}
		out += "@"
	}
	out += u.Host
	switch {
	case hasPath:
		out += "/" + Redacted
	case !path:
		out += u.EscapedPath()
	}
	return out
}

// redactTarget keeps an Apprise target's service name. The index lets the
// placeholder be matched back after the list is edited.
func redactTarget(s string, i int) string {
	scheme, _, ok := strings.Cut(s, "://")
	if !ok {
		scheme = "unknown"
	}
	return scheme + "://" + Redacted + "#" + strconv.Itoa(i)
}

// destination is where a config sends its secrets: scheme, host and port.
func destination(m map[string]any) string {
	for _, f := range []string{"url", "broker"} {
		if v, ok := m[f].(string); ok && v != "" {
			u, err := url.Parse(v)
			if err != nil {
				return v
			}
			return strings.ToLower(u.Scheme + "://" + u.Host)
		}
	}
	return ""
}

var errReenter = errors.New("the destination changed: enter its secrets again")

// MergeSecrets puts stored values back where the client returned a
// placeholder. Secrets are only carried over to the destination they were
// entered for.
func MergeSecrets(newCfg, oldCfg json.RawMessage) (json.RawMessage, error) {
	var n, o map[string]any
	if json.Unmarshal(newCfg, &n) != nil || json.Unmarshal(oldCfg, &o) != nil {
		return newCfg, nil
	}
	same := destination(n) == destination(o)

	for _, f := range []string{"url", "broker"} {
		v, ok := n[f].(string)
		if !ok || !strings.Contains(v, Redacted) {
			continue
		}
		old, _ := o[f].(string)
		if v != redactURL(old, f == "url") {
			return nil, errReenter
		}
		n[f] = old
		same = destination(n) == destination(o)
	}
	for _, f := range secretFields {
		if v, ok := n[f].(string); ok && v == Redacted {
			if !same {
				return nil, errReenter
			}
			n[f] = o[f]
		}
	}
	if list, ok := n["urls"].([]any); ok {
		old, _ := o["urls"].([]any)
		for i, v := range list {
			s, ok := v.(string)
			if !ok || !strings.Contains(s, Redacted) {
				continue
			}
			_, num, _ := strings.Cut(s, "#")
			j, err := strconv.Atoi(num)
			if err != nil || j < 0 || j >= len(old) {
				return nil, errors.New("unknown target placeholder: enter the target URL again")
			}
			prev, _ := old[j].(string)
			if !same || s != redactTarget(prev, j) {
				return nil, errReenter
			}
			list[i] = prev
		}
	}
	return json.Marshal(n)
}

var urlInText = regexp.MustCompile(`(?i)\b(https?|wss?|tcp|ssl|tls|mqtts?)://[^\s"']+`)

// ScrubURLs shortens every URL in a message to its scheme and host, so that
// keys and credentials do not reach the log or the stored delivery state.
func ScrubURLs(msg string) string {
	return urlInText.ReplaceAllStringFunc(msg, func(raw string) string {
		trail := ""
		for strings.HasSuffix(raw, ":") || strings.HasSuffix(raw, ",") {
			raw, trail = raw[:len(raw)-1], raw[len(raw)-1:]+trail
		}
		u, err := url.Parse(raw)
		if err != nil || u.Host == "" {
			return Redacted + trail
		}
		out := u.Scheme + "://" + u.Host
		if (u.Path != "" && u.Path != "/") || u.RawQuery != "" {
			out += "/…"
		}
		return out + trail
	})
}
