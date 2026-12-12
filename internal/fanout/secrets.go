// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package fanout

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"reflect"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

// Redacted stands in for a stored secret in configs returned by the API.
const Redacted = "********"

var secretFields = []string{"secret", "password", "token"}

// checkKeys refuses a config whose keys are not spelled exactly as documented.
// The decoder also accepts other letter cases (including look-alikes such as
// the Kelvin sign for "k"), which would let a second "broker" key replace the
// one the secret checks looked at.
func checkKeys(typ string, cfg json.RawMessage) error {
	t, ok := map[string]any{"webhook": WebhookConfig{}, "apprise": AppriseConfig{}, "mqtt": MQTTConfig{}, "community": CommunityConfig{}, "influxdb": InfluxConfig{}, "postgres": PostgresConfig{}}[typ]
	if !ok {
		return nil // build reports the unknown type
	}
	var m map[string]json.RawMessage
	if err := json.Unmarshal(cfg, &m); err != nil {
		return fmt.Errorf("invalid config: %w", err)
	}
	known := map[string]bool{}
	for _, f := range reflect.VisibleFields(reflect.TypeOf(t)) {
		if name, _, _ := strings.Cut(f.Tag.Get("json"), ","); name != "" {
			known[name] = true
		}
	}
	for k := range m {
		if !known[k] {
			return fmt.Errorf("invalid config: unknown field %q", k)
		}
	}
	return nil
}

// RedactConfig removes secrets from an integration config: secret fields,
// Apprise target URLs, credentials in a broker URL, and the path and query of
// a webhook or Apprise URL, which is where those services put their keys.
func RedactConfig(cfg json.RawMessage) json.RawMessage {
	var m map[string]any
	if json.Unmarshal(cfg, &m) != nil {
		return cfg
	}
	// Keys are matched the way the decoder matches them, so that a config
	// saved with other letter cases is redacted too.
	for k, v := range m {
		switch s, _ := v.(string); {
		case slices.ContainsFunc(secretFields, func(f string) bool { return strings.EqualFold(k, f) }):
			if s != "" {
				m[k] = Redacted
			}
		case strings.EqualFold(k, "url") && s != "":
			m[k] = redactURL(s, true)
		case strings.EqualFold(k, "broker") && s != "":
			m[k] = redactURL(s, false)
		case strings.EqualFold(k, "urls"):
			list, _ := v.([]any)
			for i, e := range list {
				if t, ok := e.(string); ok {
					list[i] = redactTarget(t, i)
				}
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

// destination is where a config sends its secrets: scheme, host and port,
// and for a database also the database and user name.
func destination(m map[string]any) string {
	var out []string
	for _, f := range []string{"url", "broker"} {
		v, _ := m[f].(string)
		if u, err := url.Parse(v); err == nil && v != "" {
			v = strings.ToLower(u.Scheme + "://" + u.Host)
		}
		out = append(out, v)
	}
	host, _ := m["host"].(string)
	db, _ := m["database"].(string)
	user, _ := m["user"].(string)
	out = append(out, strings.ToLower(host), portString(m["port"]), db, user)
	return strings.Join(out, " ")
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
