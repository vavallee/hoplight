// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package config

import (
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// clearEnv removes every HOPLIGHT_ variable so a developer's shell cannot leak
// into a test, then applies set.
func clearEnv(t *testing.T, set map[string]string) {
	t.Helper()
	for _, kv := range os.Environ() {
		name, _, _ := strings.Cut(kv, "=")
		if strings.HasPrefix(name, "HOPLIGHT_") {
			t.Setenv(name, "")
			if err := os.Unsetenv(name); err != nil {
				t.Fatal(err)
			}
		}
	}
	for k, v := range set {
		t.Setenv(k, v)
	}
}

func mustLoad(t *testing.T, set map[string]string) *Config {
	t.Helper()
	clearEnv(t, set)
	c, err := Load()
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	return c
}

func loadError(t *testing.T, set map[string]string) string {
	t.Helper()
	clearEnv(t, set)
	_, err := Load()
	if err == nil {
		t.Fatalf("Load accepted %v", set)
	}
	return err.Error()
}

var tcpRadio = map[string]string{"HOPLIGHT_RADIO_TCP_ADDR": "192.0.2.10:5000"}

func with(base map[string]string, extra map[string]string) map[string]string {
	out := map[string]string{}
	for k, v := range base {
		out[k] = v
	}
	for k, v := range extra {
		out[k] = v
	}
	return out
}

func TestDefaults(t *testing.T) {
	c := mustLoad(t, tcpRadio)
	checks := []struct {
		name      string
		got, want any
	}{
		{"Listen", c.Listen, ":8080"},
		{"DataDir", c.DataDir, "/data"},
		{"LogLevel", c.LogLevel, "info"},
		{"LogFormat", c.LogFormat, "json"},
		{"BaseURL", c.BaseURL.String(), "http://localhost:8080"},
		{"TxMinSpacing", c.TxMinSpacing, 30 * time.Second},
		{"PacketRetention", c.PacketRetention, 720 * time.Hour},
		{"MessageRetention", c.MessageRetention, time.Duration(0)},
		{"ContactRetention", c.ContactRetention, time.Duration(0)},
		{"SimSeed", c.SimSeed, uint64(1)},
		{"Transport", c.Radio.Transport, "tcp"},
		{"SerialPort", c.Radio.SerialPort, "/dev/ttyUSB0"},
		{"SerialBaud", c.Radio.SerialBaud, 115200},
		{"ClockSync", c.Radio.ClockSync, true},
		{"TxMinGap", c.Radio.TxMinGap, 2 * time.Second},
		{"RepeaterPoll", c.Radio.RepeaterPoll, time.Duration(0)},
		{"AuthMode", c.Auth.Mode, AuthLocal},
		{"SessionTTL", c.Auth.SessionTTL, 168 * time.Hour},
		{"SessionIdleTTL", c.Auth.SessionIdleTTL, 24 * time.Hour},
		{"CookieSecure", c.Auth.CookieSecure, false},
		{"OIDCGroupsClaim", c.Auth.OIDCGroupsClaim, "groups"},
		{"OIDCScopes", strings.Join(c.Auth.OIDCScopes, ","), "openid,profile,email,groups"},
		{"ProxyUserHeader", c.Auth.ProxyUserHeader, "X-authentik-username"},
		{"ProxyGroupsHeader", c.Auth.ProxyGroupsHeader, "X-authentik-groups"},
		{"ProxyEmailHeader", c.Auth.ProxyEmailHeader, "X-authentik-email"},
		{"ProxyNameHeader", c.Auth.ProxyNameHeader, "X-authentik-name"},
	}
	for _, ch := range checks {
		if ch.got != ch.want {
			t.Errorf("%s = %v, want %v", ch.name, ch.got, ch.want)
		}
	}
	if c.MetricsListen != "" || c.SecretKey != "" || len(c.EgressAllow) != 0 || len(c.TrustedProxies) != 0 {
		t.Error("optional settings are not empty by default")
	}
}

func TestOverrides(t *testing.T) {
	c := mustLoad(t, with(tcpRadio, map[string]string{
		"HOPLIGHT_LISTEN":            ":9000",
		"HOPLIGHT_METRICS_LISTEN":    ":9090",
		"HOPLIGHT_DATA_DIR":          "/var/lib/hoplight",
		"HOPLIGHT_PACKET_RETENTION":  "48h",
		"HOPLIGHT_MESSAGE_RETENTION": "2160h",
		"HOPLIGHT_TX_MIN_SPACING":    "45s",
		"HOPLIGHT_RADIO_TX_MIN_GAP":  "500ms",
		"HOPLIGHT_SIM_SEED":          "42",
		"HOPLIGHT_SESSION_TTL":       "1h",
		"HOPLIGHT_SESSION_IDLE_TTL":  "10m",
	}))
	if c.Listen != ":9000" || c.MetricsListen != ":9090" || c.DataDir != "/var/lib/hoplight" {
		t.Errorf("listen/data overrides lost: %+v", c)
	}
	if c.PacketRetention != 48*time.Hour || c.MessageRetention != 2160*time.Hour {
		t.Errorf("retention overrides lost: %v %v", c.PacketRetention, c.MessageRetention)
	}
	if c.TxMinSpacing != 45*time.Second || c.Radio.TxMinGap != 500*time.Millisecond {
		t.Errorf("spacing overrides lost: %v %v", c.TxMinSpacing, c.Radio.TxMinGap)
	}
	if c.SimSeed != 42 {
		t.Errorf("SimSeed = %d", c.SimSeed)
	}
	if c.Auth.SessionTTL != time.Hour || c.Auth.SessionIdleTTL != 10*time.Minute {
		t.Errorf("session overrides lost: %v %v", c.Auth.SessionTTL, c.Auth.SessionIdleTTL)
	}
}

func TestDurationsRejectGarbage(t *testing.T) {
	for _, name := range []string{
		"TX_MIN_SPACING", "PACKET_RETENTION", "MESSAGE_RETENTION", "CONTACT_RETENTION",
		"RADIO_TX_MIN_GAP", "REPEATER_POLL", "SESSION_TTL", "SESSION_IDLE_TTL",
	} {
		for _, bad := range []string{"soon", "10", "1d"} {
			msg := loadError(t, with(tcpRadio, map[string]string{"HOPLIGHT_" + name: bad}))
			if !strings.Contains(msg, "HOPLIGHT_"+name) {
				t.Errorf("%s=%q: error does not name the variable: %s", name, bad, msg)
			}
		}
	}
}

func TestRepeaterPollMinimum(t *testing.T) {
	for ok, want := range map[string]time.Duration{"0": 0, "15m": 15 * time.Minute, "1h": time.Hour} {
		if c := mustLoad(t, with(tcpRadio, map[string]string{"HOPLIGHT_REPEATER_POLL": ok})); c.Radio.RepeaterPoll != want {
			t.Errorf("%s: poll = %v, want %v", ok, c.Radio.RepeaterPoll, want)
		}
	}
	for _, bad := range []string{"1m", "14m59s", "1s", "-30m"} {
		msg := loadError(t, with(tcpRadio, map[string]string{"HOPLIGHT_REPEATER_POLL": bad}))
		if !strings.Contains(msg, "HOPLIGHT_REPEATER_POLL") || !strings.Contains(msg, "15m") {
			t.Errorf("%s: unhelpful error: %s", bad, msg)
		}
	}
}

func TestTransportValidation(t *testing.T) {
	if msg := loadError(t, nil); !strings.Contains(msg, "HOPLIGHT_RADIO_TCP_ADDR is required") {
		t.Errorf("tcp without address: %s", msg)
	}
	if msg := loadError(t, map[string]string{"HOPLIGHT_RADIO_TCP_ADDR": "192.0.2.10"}); !strings.Contains(msg, "HOPLIGHT_RADIO_TCP_ADDR") {
		t.Errorf("address without port: %s", msg)
	}
	if msg := loadError(t, map[string]string{"HOPLIGHT_RADIO_TRANSPORT": "bluetooth"}); !strings.Contains(msg, "must be tcp, serial, sim or none") {
		t.Errorf("unknown transport: %s", msg)
	}
	for _, tr := range []string{"serial", "sim", "none", "SIM"} {
		c := mustLoad(t, map[string]string{"HOPLIGHT_RADIO_TRANSPORT": tr})
		if c.Radio.Transport != strings.ToLower(tr) {
			t.Errorf("transport %q loaded as %q", tr, c.Radio.Transport)
		}
	}
}

func TestSerialBaudMustBeNumber(t *testing.T) {
	msg := loadError(t, map[string]string{"HOPLIGHT_RADIO_TRANSPORT": "serial", "HOPLIGHT_RADIO_SERIAL_BAUD": "fast"})
	if !strings.Contains(msg, "HOPLIGHT_RADIO_SERIAL_BAUD") {
		t.Errorf("error does not name the variable: %s", msg)
	}
}

func TestBooleansRejectGarbage(t *testing.T) {
	for _, name := range []string{"RADIO_CLOCK_SYNC", "COOKIE_SECURE"} {
		msg := loadError(t, with(tcpRadio, map[string]string{"HOPLIGHT_" + name: "maybe"}))
		if !strings.Contains(msg, "HOPLIGHT_"+name) {
			t.Errorf("%s: %s", name, msg)
		}
	}
}

func TestSimSeedMustBeUnsigned(t *testing.T) {
	for _, bad := range []string{"-1", "abc", "1.5"} {
		loadError(t, with(tcpRadio, map[string]string{"HOPLIGHT_SIM_SEED": bad}))
	}
}

func TestBaseURL(t *testing.T) {
	c := mustLoad(t, with(tcpRadio, map[string]string{"HOPLIGHT_BASE_URL": "https://mesh.example.net/hop/"}))
	if c.BaseURL.Path != "/hop" {
		t.Errorf("trailing slash kept: %q", c.BaseURL.Path)
	}
	if !c.Auth.CookieSecure {
		t.Error("https base URL should default cookies to Secure")
	}
	c = mustLoad(t, with(tcpRadio, map[string]string{"HOPLIGHT_BASE_URL": "https://mesh.example.net", "HOPLIGHT_COOKIE_SECURE": "false"}))
	if c.Auth.CookieSecure {
		t.Error("explicit COOKIE_SECURE=false ignored")
	}
	for _, bad := range []string{"mesh.example.net", "ftp://mesh.example.net", "http://", "/relative"} {
		msg := loadError(t, with(tcpRadio, map[string]string{"HOPLIGHT_BASE_URL": bad}))
		if !strings.Contains(msg, "HOPLIGHT_BASE_URL") {
			t.Errorf("%q: %s", bad, msg)
		}
	}
}

func TestAuthModeValidation(t *testing.T) {
	if msg := loadError(t, with(tcpRadio, map[string]string{"HOPLIGHT_AUTH_MODE": "ldap"})); !strings.Contains(msg, "HOPLIGHT_AUTH_MODE") {
		t.Errorf("unknown mode: %s", msg)
	}
	c := mustLoad(t, with(tcpRadio, map[string]string{"HOPLIGHT_AUTH_MODE": "LOCAL"}))
	if c.Auth.Mode != AuthLocal || !c.Auth.LocalEnabled() || c.Auth.OIDCEnabled() {
		t.Errorf("local mode flags wrong: %+v", c.Auth)
	}
}

func TestOIDCRequiresIssuerClientAndSomeWayIn(t *testing.T) {
	for _, mode := range []string{"oidc", "oidc+local"} {
		base := with(tcpRadio, map[string]string{"HOPLIGHT_AUTH_MODE": mode})
		if msg := loadError(t, base); !strings.Contains(msg, "HOPLIGHT_OIDC_ISSUER") || !strings.Contains(msg, "nobody can sign in") {
			t.Errorf("%s with nothing set: %s", mode, msg)
		}
		complete := with(base, map[string]string{
			"HOPLIGHT_OIDC_ISSUER": "https://id.example.net", "HOPLIGHT_OIDC_CLIENT_ID": "hoplight",
			"HOPLIGHT_OIDC_ADMIN_GROUPS": " admins , ops ",
		})
		c := mustLoad(t, complete)
		if !c.Auth.OIDCEnabled() {
			t.Errorf("%s: OIDC not enabled", mode)
		}
		if got := strings.Join(c.Auth.OIDCAdminGroups, "|"); got != "admins|ops" {
			t.Errorf("group list not trimmed: %q", got)
		}
	}
}

func TestOIDCDefaultRole(t *testing.T) {
	base := with(tcpRadio, map[string]string{
		"HOPLIGHT_AUTH_MODE": "oidc", "HOPLIGHT_OIDC_ISSUER": "https://id.example.net", "HOPLIGHT_OIDC_CLIENT_ID": "hoplight",
	})
	c := mustLoad(t, with(base, map[string]string{"HOPLIGHT_OIDC_DEFAULT_ROLE": "Viewer"}))
	if c.Auth.OIDCDefaultRole != "viewer" {
		t.Errorf("role = %q", c.Auth.OIDCDefaultRole)
	}
	if msg := loadError(t, with(base, map[string]string{"HOPLIGHT_OIDC_DEFAULT_ROLE": "root"})); !strings.Contains(msg, "HOPLIGHT_OIDC_DEFAULT_ROLE") {
		t.Errorf("bad role: %s", msg)
	}
}

func TestProxyModeNeedsTrustedProxies(t *testing.T) {
	base := with(tcpRadio, map[string]string{"HOPLIGHT_AUTH_MODE": "proxy"})
	if msg := loadError(t, base); !strings.Contains(msg, "HOPLIGHT_TRUSTED_PROXIES") {
		t.Errorf("proxy without trusted proxies: %s", msg)
	}
	c := mustLoad(t, with(base, map[string]string{"HOPLIGHT_TRUSTED_PROXIES": "192.0.2.7"}))
	if len(c.TrustedProxies) != 1 {
		t.Fatalf("trusted proxies: %v", c.TrustedProxies)
	}
}

func TestPrefixLists(t *testing.T) {
	c := mustLoad(t, with(tcpRadio, map[string]string{
		"HOPLIGHT_TRUSTED_PROXIES": "192.0.2.7, 198.51.100.77/24, 2001:db8::1",
		"HOPLIGHT_EGRESS_ALLOW":    "10.1.2.3/8",
	}))
	want := []string{"192.0.2.7/32", "198.51.100.0/24", "2001:db8::1/128"}
	for i, w := range want {
		if c.TrustedProxies[i] != netip.MustParsePrefix(w) {
			t.Errorf("trusted[%d] = %v, want %s", i, c.TrustedProxies[i], w)
		}
	}
	if len(c.EgressAllow) != 1 || c.EgressAllow[0] != netip.MustParsePrefix("10.0.0.0/8") {
		t.Errorf("egress not masked: %v", c.EgressAllow)
	}
	for _, name := range []string{"TRUSTED_PROXIES", "EGRESS_ALLOW"} {
		msg := loadError(t, with(tcpRadio, map[string]string{"HOPLIGHT_" + name: "not-a-cidr"}))
		if !strings.Contains(msg, "HOPLIGHT_"+name) {
			t.Errorf("%s: %s", name, msg)
		}
	}
}

func TestFileVariants(t *testing.T) {
	dir := t.TempDir()
	secret := filepath.Join(dir, "pw")
	if err := os.WriteFile(secret, []byte("  s3cret-value\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	c := mustLoad(t, with(tcpRadio, map[string]string{"HOPLIGHT_BOOTSTRAP_ADMIN_PASSWORD_FILE": secret}))
	if c.Auth.BootstrapAdminPassword != "s3cret-value" {
		t.Errorf("file value not trimmed: %q", c.Auth.BootstrapAdminPassword)
	}
	c = mustLoad(t, with(tcpRadio, map[string]string{
		"HOPLIGHT_BOOTSTRAP_ADMIN_PASSWORD_FILE": secret, "HOPLIGHT_BOOTSTRAP_ADMIN_PASSWORD": "direct",
	}))
	if c.Auth.BootstrapAdminPassword != "direct" {
		t.Errorf("direct variable should win over _FILE: %q", c.Auth.BootstrapAdminPassword)
	}
	msg := loadError(t, with(tcpRadio, map[string]string{"HOPLIGHT_SECRET_KEY_FILE": filepath.Join(dir, "missing")}))
	if !strings.Contains(msg, "HOPLIGHT_SECRET_KEY_FILE") {
		t.Errorf("missing file error: %s", msg)
	}
}

func TestAllProblemsReportedTogether(t *testing.T) {
	msg := loadError(t, map[string]string{
		"HOPLIGHT_RADIO_TRANSPORT": "tcp", "HOPLIGHT_REPEATER_POLL": "1m", "HOPLIGHT_SESSION_TTL": "soon",
	})
	for _, want := range []string{"HOPLIGHT_RADIO_TCP_ADDR", "HOPLIGHT_REPEATER_POLL", "HOPLIGHT_SESSION_TTL"} {
		if !strings.Contains(msg, want) {
			t.Errorf("error omits %s: %s", want, msg)
		}
	}
}

func TestSimSeedHistory(t *testing.T) {
	sim := map[string]string{"HOPLIGHT_RADIO_TRANSPORT": "sim"}
	if c := mustLoad(t, sim); c.SimSeedHistory != 0 {
		t.Errorf("default %s, want off", c.SimSeedHistory)
	}
	for in, want := range map[string]time.Duration{"14d": 14 * 24 * time.Hour, "7d": 7 * 24 * time.Hour, "336h": 336 * time.Hour, "0": 0, "1d12h": 36 * time.Hour} {
		c := mustLoad(t, with(sim, map[string]string{"HOPLIGHT_SIM_SEED_HISTORY": in}))
		if c.SimSeedHistory != want {
			t.Errorf("%q: got %s, want %s", in, c.SimSeedHistory, want)
		}
	}
	for _, bad := range []string{"abc", "-1d", "90d", "14"} {
		loadError(t, with(sim, map[string]string{"HOPLIGHT_SIM_SEED_HISTORY": bad}))
	}
	// Never for a real radio.
	msg := loadError(t, with(tcpRadio, map[string]string{"HOPLIGHT_SIM_SEED_HISTORY": "14d"}))
	if !strings.Contains(msg, "HOPLIGHT_SIM_SEED_HISTORY") || !strings.Contains(msg, "sim") {
		t.Errorf("unhelpful error: %s", msg)
	}
}
