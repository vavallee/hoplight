// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package fanout

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"syscall"
	"time"
)

// Egress policy: integrations are configured by admins, but a compromised
// or careless admin account (or a stolen token) must not turn HopLight into
// a probe for the host's loopback, link-local metadata services or the
// cluster network. Destinations are checked on the resolved IP at dial time,
// so DNS rebinding and redirects are covered too.

var blockedPrefixes = mustPrefixes(
	"0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12",
	"192.0.0.0/24", "192.168.0.0/16", "198.18.0.0/15", "224.0.0.0/4", "240.0.0.0/4",
	"::/96", "fc00::/7", "fe80::/10", "fec0::/10", "ff00::/8",
	// Ranges that carry an IPv4 address inside an IPv6 one, which a gateway
	// would translate to an internal destination.
	"::ffff:0:0:0/96", "64:ff9b::/96", "64:ff9b:1::/48", "2002::/16",
)

// alwaysBlocked cannot be allowlisted: loopback and cloud metadata and
// credential endpoints.
var alwaysBlocked = mustPrefixes("127.0.0.0/8", "::1/128", "fd00:ec2::254/128",
	"169.254.169.254/32", "169.254.170.2/32", "169.254.170.23/32", "100.100.100.200/32")

func mustPrefixes(ss ...string) []netip.Prefix {
	out := make([]netip.Prefix, len(ss))
	for i, s := range ss {
		out[i] = netip.MustParsePrefix(s)
	}
	return out
}

// ErrBlockedDestination is returned when the egress policy refuses a dial.
var ErrBlockedDestination = errors.New("destination address is not allowed by the egress policy (set HOPLIGHT_EGRESS_ALLOW to permit private ranges)")

// Policy decides which resolved addresses integrations may connect to.
type Policy struct {
	Allow []netip.Prefix // private ranges explicitly permitted
}

// Permitted reports whether ip may be dialled.
func (p Policy) Permitted(ip netip.Addr) bool {
	ip = ip.Unmap()
	for _, b := range alwaysBlocked {
		if b.Contains(ip) {
			return false
		}
	}
	for _, a := range p.Allow {
		if a.Contains(ip) {
			return true
		}
	}
	for _, b := range blockedPrefixes {
		if b.Contains(ip) {
			return false
		}
	}
	return true
}

// Dialer returns a net.Dialer enforcing the policy.
func (p Policy) Dialer() *net.Dialer {
	return &net.Dialer{
		Timeout:   10 * time.Second,
		KeepAlive: 30 * time.Second,
		Control: func(_, address string, _ syscall.RawConn) error {
			host, _, err := net.SplitHostPort(address)
			if err != nil {
				return err
			}
			ip, err := netip.ParseAddr(host)
			if err != nil {
				return fmt.Errorf("egress: unexpected address %q", address)
			}
			if !p.Permitted(ip) {
				return fmt.Errorf("%w: %s", ErrBlockedDestination, ip)
			}
			return nil
		},
	}
}

// HTTPClient returns a client whose connections obey the policy.
func (p Policy) HTTPClient(timeout time.Duration) *http.Client {
	d := p.Dialer()
	tr := &http.Transport{
		DialContext:           d.DialContext,
		Proxy:                 nil, // never route integration traffic via env proxies
		ForceAttemptHTTP2:     true,
		MaxIdleConns:          10,
		IdleConnTimeout:       60 * time.Second,
		TLSHandshakeTimeout:   10 * time.Second,
		ResponseHeaderTimeout: timeout,
	}
	return &http.Client{
		Transport: tr,
		Timeout:   timeout,
		CheckRedirect: func(req *http.Request, via []*http.Request) error {
			if len(via) >= 3 {
				return errors.New("too many redirects")
			}
			if req.URL.Scheme != "https" && req.URL.Scheme != "http" {
				return errors.New("redirect to unsupported scheme")
			}
			if req.URL.Scheme == "http" && via[len(via)-1].URL.Scheme == "https" {
				return errors.New("redirect from https to http refused")
			}
			return nil
		},
	}
}

// ValidateURL checks scheme and host syntax (address checks happen at dial).
func ValidateURL(raw string, schemes ...string) (*url.URL, error) {
	u, err := url.Parse(raw)
	if err != nil {
		return nil, fmt.Errorf("invalid URL: %w", err)
	}
	ok := false
	for _, s := range schemes {
		if u.Scheme == s {
			ok = true
		}
	}
	if !ok {
		return nil, fmt.Errorf("URL scheme must be one of %v", schemes)
	}
	if u.Hostname() == "" {
		return nil, errors.New("URL has no host")
	}
	if u.User != nil && u.Scheme != "mqtt" && u.Scheme != "tcp" && u.Scheme != "ssl" && u.Scheme != "tls" {
		return nil, errors.New("put credentials in the integration's fields, not in the URL")
	}
	return u, nil
}

// probe resolves a host and reports whether every address is permitted, for
// early feedback when an integration is saved.
func (p Policy) probe(ctx context.Context, host string) error {
	addrs, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
	if err != nil {
		return fmt.Errorf("resolve %s: %w", host, err)
	}
	for _, a := range addrs {
		if !p.Permitted(a) {
			return fmt.Errorf("%w: %s resolves to %s", ErrBlockedDestination, host, a)
		}
	}
	return nil
}
