// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

// Package config loads HopLight's runtime configuration from environment
// variables. Every variable is prefixed HOPLIGHT_. Any variable may instead be
// supplied as HOPLIGHT_<NAME>_FILE pointing at a file whose trimmed contents
// are the value (Docker/Kubernetes secrets).
package config

import (
	"errors"
	"fmt"
	"math"
	"net"
	"net/netip"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// AuthMode selects how users authenticate.
type AuthMode string

const (
	// AuthOIDC uses an OpenID Connect provider (Authentik, Keycloak, ...).
	AuthOIDC AuthMode = "oidc"
	// AuthLocal uses username/password accounts stored in the database.
	AuthLocal AuthMode = "local"
	// AuthOIDCLocal enables both; local accounts act as break-glass access.
	AuthOIDCLocal AuthMode = "oidc+local"
	// AuthProxy trusts identity headers set by a forward-auth proxy
	// (Authentik proxy outpost, oauth2-proxy) reached from TrustedProxies.
	AuthProxy AuthMode = "proxy"
)

// Config is the fully-resolved runtime configuration.
type Config struct {
	Listen        string
	MetricsListen string // empty: metrics served on main listener behind auth
	BaseURL       *url.URL
	DataDir       string
	LogLevel      string
	LogFormat     string

	Radio RadioConfig
	Auth  AuthConfig
	Map   MapConfig

	TrustedProxies []netip.Prefix

	// TxMinSpacing is the minimum gap enforced between radio transmissions
	// that HopLight originates on its own (diagnostic runs, polling).
	TxMinSpacing time.Duration
	// Retention for raw packet capture.
	PacketRetention time.Duration
	// MessageRetention and ContactRetention are off when zero.
	MessageRetention time.Duration
	ContactRetention time.Duration
	// SecretKey is the base64 32-byte key for encrypting stored secrets.
	// Empty: generated on first start at <DataDir>/secret.key.
	SecretKey string
	// EgressAllow lists private CIDRs integrations may reach (webhook,
	// Apprise, MQTT targets inside the LAN/cluster). Loopback and cloud
	// metadata addresses are always refused.
	EgressAllow []netip.Prefix
	// MaxCoverageKM drops heard nodes placed further away than this from
	// the antenna coverage view, as bad GPS data.
	MaxCoverageKM float64
	// SimSeed seeds the simulated radio (transport "sim").
	SimSeed uint64
	// SimSeedHistory is how much generated history the simulator stores when
	// the database is empty (transport "sim" only). Zero is off.
	SimSeedHistory time.Duration
}

// MapConfig describes the raster basemap the UI draws.
type MapConfig struct {
	// TileURL is a template containing {z}, {x} and {y}.
	TileURL     string
	Attribution string
}

// TileOrigin returns scheme://host of the tile server, the one third-party
// origin the Content-Security-Policy admits.
func (m MapConfig) TileOrigin() string {
	u, err := url.Parse(m.TileURL)
	if err != nil || u.Host == "" {
		return ""
	}
	return u.Scheme + "://" + u.Host
}

// RadioConfig describes how to reach the companion radio.
type RadioConfig struct {
	Transport  string // tcp | serial | sim | none
	TCPAddr    string
	SerialPort string
	SerialBaud int
	// ClockSync sets the radio clock from the host at connect time.
	ClockSync bool
	// TxMinGap spaces the transmissions caused by API requests.
	TxMinGap time.Duration
	// RepeaterPoll, when set, requests status and telemetry from favourite
	// repeaters and room servers this often (0 = off).
	RepeaterPoll time.Duration
	// MaxHopKM is the furthest a single radio hop is taken to reach when
	// choosing between relays that share a path hash.
	MaxHopKM float64
}

// AuthConfig holds authentication settings.
type AuthConfig struct {
	Mode AuthMode

	OIDCIssuer         string
	OIDCClientID       string
	OIDCClientSecret   string
	OIDCScopes         []string
	OIDCGroupsClaim    string
	OIDCAdminGroups    []string
	OIDCOperatorGroups []string
	OIDCViewerGroups   []string
	// OIDCDefaultRole is granted when no group matches. Empty denies access.
	OIDCDefaultRole string

	ProxyUserHeader   string
	ProxyEmailHeader  string
	ProxyGroupsHeader string
	ProxyNameHeader   string

	// BootstrapAdminPassword creates local user "admin" at startup if missing.
	BootstrapAdminPassword string

	SessionTTL     time.Duration
	SessionIdleTTL time.Duration
	// CookieSecure forces the Secure cookie attribute. Defaults to true when
	// BaseURL is https.
	CookieSecure bool
}

func env(name string) (string, error) {
	key := "HOPLIGHT_" + name
	if v, ok := os.LookupEnv(key); ok {
		return strings.TrimSpace(v), nil
	}
	if p, ok := os.LookupEnv(key + "_FILE"); ok && p != "" {
		b, err := os.ReadFile(p) //nolint:gosec // operator-supplied secret path
		if err != nil {
			return "", fmt.Errorf("%s_FILE: %w", key, err)
		}
		return strings.TrimSpace(string(b)), nil
	}
	return "", nil
}

func list(s string) []string {
	var out []string
	for _, p := range strings.Split(s, ",") {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}

// Load reads configuration from the environment and validates it.
func Load() (*Config, error) {
	var errs []error
	get := func(name, def string) string {
		v, err := env(name)
		if err != nil {
			errs = append(errs, err)
		}
		if v == "" {
			return def
		}
		return v
	}
	dur := func(name, def string) time.Duration {
		s := get(name, def)
		d, err := time.ParseDuration(s)
		if err != nil {
			errs = append(errs, fmt.Errorf("HOPLIGHT_%s: %w", name, err))
		}
		return d
	}
	positive := func(name, def string) float64 {
		s := get(name, def)
		f, err := strconv.ParseFloat(s, 64)
		if err != nil || math.IsNaN(f) || math.IsInf(f, 0) || f <= 0 {
			errs = append(errs, fmt.Errorf("HOPLIGHT_%s must be a number above 0, got %q", name, s))
		}
		return f
	}
	boolean := func(name string, def bool) bool {
		s := get(name, strconv.FormatBool(def))
		b, err := strconv.ParseBool(s)
		if err != nil {
			errs = append(errs, fmt.Errorf("HOPLIGHT_%s: %w", name, err))
		}
		return b
	}

	c := &Config{
		Listen:           get("LISTEN", ":8080"),
		MetricsListen:    get("METRICS_LISTEN", ""),
		DataDir:          get("DATA_DIR", "/data"),
		LogLevel:         get("LOG_LEVEL", "info"),
		LogFormat:        get("LOG_FORMAT", "json"),
		TxMinSpacing:     dur("TX_MIN_SPACING", "30s"),
		PacketRetention:  dur("PACKET_RETENTION", "720h"),
		MessageRetention: dur("MESSAGE_RETENTION", "0"),
		ContactRetention: dur("CONTACT_RETENTION", "0"),
		SecretKey:        get("SECRET_KEY", ""),
		MaxCoverageKM:    positive("MAX_COVERAGE_KM", "1000"),
	}
	for _, cidr := range list(get("EGRESS_ALLOW", "")) {
		p, err := netip.ParsePrefix(cidr)
		if err != nil {
			errs = append(errs, fmt.Errorf("HOPLIGHT_EGRESS_ALLOW: %w", err))
			continue
		}
		c.EgressAllow = append(c.EgressAllow, p.Masked())
	}
	if seed, err := strconv.ParseUint(get("SIM_SEED", "1"), 10, 64); err != nil {
		errs = append(errs, fmt.Errorf("HOPLIGHT_SIM_SEED: %w", err))
	} else {
		c.SimSeed = seed
	}

	if v := get("SIM_SEED_HISTORY", "0"); v != "0" {
		d, err := parseSpan(v)
		switch {
		case err != nil:
			errs = append(errs, fmt.Errorf("HOPLIGHT_SIM_SEED_HISTORY: %w", err))
		case d > maxSimHistory:
			errs = append(errs, fmt.Errorf("HOPLIGHT_SIM_SEED_HISTORY is at most 60d, got %q", v))
		default:
			c.SimSeedHistory = d
		}
	}

	base := get("BASE_URL", "http://localhost:8080")
	u, err := url.Parse(base)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		errs = append(errs, fmt.Errorf("HOPLIGHT_BASE_URL must be an absolute http(s) URL, got %q", base))
	} else {
		u.Path = strings.TrimRight(u.Path, "/")
		c.BaseURL = u
	}

	baud, err := strconv.Atoi(get("RADIO_SERIAL_BAUD", "115200"))
	if err != nil {
		errs = append(errs, fmt.Errorf("HOPLIGHT_RADIO_SERIAL_BAUD: %w", err))
	}
	c.Radio = RadioConfig{
		Transport:  strings.ToLower(get("RADIO_TRANSPORT", "tcp")),
		TCPAddr:    get("RADIO_TCP_ADDR", ""),
		SerialPort: get("RADIO_SERIAL_PORT", "/dev/ttyUSB0"),
		SerialBaud: baud,
		ClockSync:  boolean("RADIO_CLOCK_SYNC", true),
		TxMinGap:   dur("RADIO_TX_MIN_GAP", "2s"),
		// Not under RADIO_: it is about the mesh, not the link to the radio.
		RepeaterPoll: dur("REPEATER_POLL", "0"),
		MaxHopKM:     positive("MAX_HOP_KM", "200"),
	}
	if p := c.Radio.RepeaterPoll; p != 0 && p < 15*time.Minute {
		errs = append(errs, fmt.Errorf("HOPLIGHT_REPEATER_POLL must be 0 (off) or at least 15m, got %s", p))
	}
	if c.SimSeedHistory != 0 && c.Radio.Transport != "sim" {
		errs = append(errs, fmt.Errorf("HOPLIGHT_SIM_SEED_HISTORY needs HOPLIGHT_RADIO_TRANSPORT=sim (it is set with transport %q); generated history is never stored for a real radio", c.Radio.Transport))
	}
	switch c.Radio.Transport {
	case "tcp":
		if c.Radio.TCPAddr == "" {
			errs = append(errs, errors.New("HOPLIGHT_RADIO_TCP_ADDR is required when HOPLIGHT_RADIO_TRANSPORT=tcp"))
		} else if _, _, err := net.SplitHostPort(c.Radio.TCPAddr); err != nil {
			errs = append(errs, fmt.Errorf("HOPLIGHT_RADIO_TCP_ADDR: %w", err))
		}
	case "serial", "sim", "none":
	default:
		errs = append(errs, fmt.Errorf("HOPLIGHT_RADIO_TRANSPORT must be tcp, serial, sim or none, got %q", c.Radio.Transport))
	}

	c.Map = MapConfig{
		TileURL:     get("MAP_TILE_URL", defaultTileURL),
		Attribution: get("MAP_ATTRIBUTION", defaultAttribution),
	}
	if err := validateTileURL(c.Map.TileURL); err != nil {
		errs = append(errs, fmt.Errorf("HOPLIGHT_MAP_TILE_URL: %w", err))
	}

	a := AuthConfig{
		Mode:                   AuthMode(strings.ToLower(get("AUTH_MODE", "local"))),
		OIDCIssuer:             get("OIDC_ISSUER", ""),
		OIDCClientID:           get("OIDC_CLIENT_ID", ""),
		OIDCClientSecret:       get("OIDC_CLIENT_SECRET", ""),
		OIDCScopes:             list(get("OIDC_SCOPES", "openid,profile,email,groups")),
		OIDCGroupsClaim:        get("OIDC_GROUPS_CLAIM", "groups"),
		OIDCAdminGroups:        list(get("OIDC_ADMIN_GROUPS", "")),
		OIDCOperatorGroups:     list(get("OIDC_OPERATOR_GROUPS", "")),
		OIDCViewerGroups:       list(get("OIDC_VIEWER_GROUPS", "")),
		OIDCDefaultRole:        strings.ToLower(get("OIDC_DEFAULT_ROLE", "")),
		ProxyUserHeader:        get("PROXY_USER_HEADER", "X-authentik-username"),
		ProxyEmailHeader:       get("PROXY_EMAIL_HEADER", "X-authentik-email"),
		ProxyGroupsHeader:      get("PROXY_GROUPS_HEADER", "X-authentik-groups"),
		ProxyNameHeader:        get("PROXY_NAME_HEADER", "X-authentik-name"),
		BootstrapAdminPassword: get("BOOTSTRAP_ADMIN_PASSWORD", ""),
		SessionTTL:             dur("SESSION_TTL", "168h"),
		SessionIdleTTL:         dur("SESSION_IDLE_TTL", "24h"),
	}
	secureDefault := c.BaseURL != nil && c.BaseURL.Scheme == "https"
	a.CookieSecure = boolean("COOKIE_SECURE", secureDefault)

	switch a.Mode {
	case AuthOIDC, AuthOIDCLocal:
		if a.OIDCIssuer == "" || a.OIDCClientID == "" {
			errs = append(errs, errors.New("HOPLIGHT_OIDC_ISSUER and HOPLIGHT_OIDC_CLIENT_ID are required for oidc auth"))
		}
		if len(a.OIDCAdminGroups)+len(a.OIDCOperatorGroups)+len(a.OIDCViewerGroups) == 0 && a.OIDCDefaultRole == "" {
			errs = append(errs, errors.New("set at least one of HOPLIGHT_OIDC_{ADMIN,OPERATOR,VIEWER}_GROUPS or HOPLIGHT_OIDC_DEFAULT_ROLE, otherwise nobody can sign in"))
		}
	case AuthLocal:
	case AuthProxy:
	default:
		errs = append(errs, fmt.Errorf("HOPLIGHT_AUTH_MODE must be oidc, local, oidc+local or proxy, got %q", a.Mode))
	}
	if a.OIDCDefaultRole != "" && !validRole(a.OIDCDefaultRole) {
		errs = append(errs, fmt.Errorf("HOPLIGHT_OIDC_DEFAULT_ROLE must be admin, operator or viewer, got %q", a.OIDCDefaultRole))
	}
	c.Auth = a

	for _, p := range list(get("TRUSTED_PROXIES", "")) {
		if !strings.Contains(p, "/") {
			if ip, err := netip.ParseAddr(p); err == nil {
				c.TrustedProxies = append(c.TrustedProxies, netip.PrefixFrom(ip, ip.BitLen()))
				continue
			}
		}
		pf, err := netip.ParsePrefix(p)
		if err != nil {
			errs = append(errs, fmt.Errorf("HOPLIGHT_TRUSTED_PROXIES: %w", err))
			continue
		}
		c.TrustedProxies = append(c.TrustedProxies, pf.Masked())
	}
	if a.Mode == AuthProxy && len(c.TrustedProxies) == 0 {
		errs = append(errs, errors.New("HOPLIGHT_AUTH_MODE=proxy requires HOPLIGHT_TRUSTED_PROXIES; identity headers from any other source are ignored"))
	}

	if len(errs) > 0 {
		return nil, errors.Join(errs...)
	}
	return c, nil
}

const (
	defaultTileURL     = "https://tile.openstreetmap.org/{z}/{x}/{y}.png"
	defaultAttribution = `© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors`
)

// hostnamePattern is one DNS name: labels of letters, digits and inner hyphens.
var hostnamePattern = regexp.MustCompile(`^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)*$`)

// validateTileURL accepts a template whose host is one plain name or address
// and an optional port. The scheme and host are copied into the
// Content-Security-Policy, so a wildcard, a list, a quote or a semicolon in the
// host would widen or break the policy.
func validateTileURL(raw string) error {
	if authority := authorityOf(raw); strings.Contains(authority, "{") {
		return fmt.Errorf("the host cannot hold a placeholder such as {s}: the Content-Security-Policy needs one fixed host, so use a single tile host, got %q", raw)
	}
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return fmt.Errorf("must be an absolute http(s) URL, got %q", raw)
	}
	if u.User != nil {
		return fmt.Errorf("must not contain credentials, got %q", raw)
	}
	if host := u.Hostname(); net.ParseIP(host) == nil && !hostnamePattern.MatchString(host) {
		return fmt.Errorf("host %q must be one plain host name or IP address", host)
	}
	if port := u.Port(); port != "" {
		if n, err := strconv.Atoi(port); err != nil || n < 1 || n > 65535 {
			return fmt.Errorf("port %q must be a number from 1 to 65535", port)
		}
	}
	for _, placeholder := range []string{"{z}", "{x}", "{y}"} {
		if !strings.Contains(raw, placeholder) {
			return fmt.Errorf("must contain %s, got %q", placeholder, raw)
		}
	}
	return nil
}

// authorityOf returns the part of raw between "://" and the next "/", or "".
func authorityOf(raw string) string {
	_, rest, found := strings.Cut(raw, "://")
	if !found {
		return ""
	}
	authority, _, _ := strings.Cut(rest, "/")
	return authority
}

func validRole(r string) bool { return r == "admin" || r == "operator" || r == "viewer" }

// OIDCEnabled reports whether OIDC login is configured.
func (a AuthConfig) OIDCEnabled() bool { return a.Mode == AuthOIDC || a.Mode == AuthOIDCLocal }

// LocalEnabled reports whether local password login is configured.
func (a AuthConfig) LocalEnabled() bool { return a.Mode == AuthLocal || a.Mode == AuthOIDCLocal }

const maxSimHistory = 60 * 24 * time.Hour

// parseSpan reads a positive duration written as "14d", "1d12h" or any
// time.ParseDuration form. A bare number is refused: it has no unit.
func parseSpan(s string) (time.Duration, error) {
	var days int
	rest := s
	if i := strings.IndexByte(s, 'd'); i > 0 {
		n, err := strconv.Atoi(s[:i])
		if err != nil || n < 0 {
			return 0, fmt.Errorf("%q is not a duration such as 14d or 336h", s)
		}
		days, rest = n, s[i+1:]
	}
	var d time.Duration
	if rest != "" {
		var err error
		if d, err = time.ParseDuration(rest); err != nil {
			return 0, fmt.Errorf("%q is not a duration such as 14d or 336h", s)
		}
	}
	d += time.Duration(days) * 24 * time.Hour
	if d <= 0 {
		return 0, fmt.Errorf("%q must be above zero (use 0 to turn it off)", s)
	}
	return d, nil
}
