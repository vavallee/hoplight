// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package auth

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/vavallee/hoplight/internal/config"
	"github.com/vavallee/hoplight/internal/store"
)

// Cookie names. The __Host- prefix (Secure, Path=/, no Domain) is used when
// cookies are Secure, which pins them to this exact origin.
const (
	sessionCookieSecure   = "__Host-hoplight_session"
	sessionCookieInsecure = "hoplight_session"
	oidcCookieSecure      = "__Host-hoplight_oidc"
	oidcCookieInsecure    = "hoplight_oidc"
	// CSRFHeader carries the session's CSRF token on unsafe requests.
	CSRFHeader = "X-CSRF-Token"
)

// Service authenticates requests.
type Service struct {
	cfg     *config.Config
	store   *store.Store
	log     *slog.Logger
	oidc    *oidcProvider
	limiter *loginLimiter

	touchMu   sync.Mutex
	lastTouch map[string]int64
}

// New constructs the auth service. OIDC discovery runs lazily on first use
// so a temporarily unreachable IdP does not stop the server from starting.
func New(cfg *config.Config, st *store.Store, log *slog.Logger) *Service {
	s := &Service{cfg: cfg, store: st, log: log, limiter: newLoginLimiter(), lastTouch: map[string]int64{}}
	if cfg.Auth.OIDCEnabled() {
		s.oidc = &oidcProvider{cfg: cfg}
	}
	return s
}

// Bootstrap creates the local admin from HOPLIGHT_BOOTSTRAP_ADMIN_PASSWORD.
// An existing account is left alone: re-applying the variable at each start
// would undo a changed password and a demotion.
func (s *Service) Bootstrap(ctx context.Context) error {
	pw := s.cfg.Auth.BootstrapAdminPassword
	if pw == "" {
		if s.cfg.Auth.Mode == config.AuthLocal {
			n, err := s.store.CountAdmins(ctx)
			if err != nil {
				return err
			}
			if n == 0 {
				return errors.New("HOPLIGHT_AUTH_MODE=local with no admin account: set HOPLIGHT_BOOTSTRAP_ADMIN_PASSWORD (or _FILE) for the first start")
			}
		}
		return nil
	}
	if !s.cfg.Auth.LocalEnabled() {
		s.log.Warn("HOPLIGHT_BOOTSTRAP_ADMIN_PASSWORD is set but local auth is disabled; ignoring")
		return nil
	}
	switch _, err := s.store.UserByUsername(ctx, "admin"); {
	case err == nil:
		s.log.Info("admin account exists; HOPLIGHT_BOOTSTRAP_ADMIN_PASSWORD not applied (use `hoplight reset-password admin`)")
		return nil
	case !errors.Is(err, store.ErrNotFound):
		return err
	}
	hash, err := HashPassword(pw)
	if err != nil {
		return err
	}
	if _, err := s.store.UpsertLocalUser(ctx, "admin", hash, RoleAdmin); err != nil {
		return err
	}
	s.log.Info("bootstrap admin account created", "username", "admin")
	return nil
}

func (s *Service) sessionCookieName() string {
	if s.cfg.Auth.CookieSecure {
		return sessionCookieSecure
	}
	return sessionCookieInsecure
}

func (s *Service) oidcCookieName() string {
	if s.cfg.Auth.CookieSecure {
		return oidcCookieSecure
	}
	return oidcCookieInsecure
}

// ClientIP returns the caller's IP, honouring X-Forwarded-For only when the
// direct peer is a trusted proxy. The rightmost untrusted hop wins.
func (s *Service) ClientIP(r *http.Request) netip.Addr {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		host = r.RemoteAddr
	}
	peer, err := netip.ParseAddr(host)
	if err != nil {
		return netip.Addr{}
	}
	peer = peer.Unmap()
	if !s.trusted(peer) {
		return peer
	}
	xff := r.Header.Values("X-Forwarded-For")
	hops := []string{}
	for _, v := range xff {
		for _, h := range strings.Split(v, ",") {
			if h = strings.TrimSpace(h); h != "" {
				hops = append(hops, h)
			}
		}
	}
	for i := len(hops) - 1; i >= 0; i-- {
		ip, err := netip.ParseAddr(hops[i])
		if err != nil {
			return peer
		}
		ip = ip.Unmap()
		if !s.trusted(ip) {
			return ip
		}
		peer = ip
	}
	return peer
}

func (s *Service) trusted(ip netip.Addr) bool {
	for _, p := range s.cfg.TrustedProxies {
		if p.Contains(ip) {
			return true
		}
	}
	return false
}

func (s *Service) directPeerTrusted(r *http.Request) bool {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return false
	}
	ip, err := netip.ParseAddr(host)
	return err == nil && s.trusted(ip.Unmap())
}

// Middleware resolves the request principal (if any) and enforces CSRF on
// cookie-authenticated unsafe requests. It never rejects anonymous requests;
// handlers use Require.
func (s *Service) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p, csrf, err := s.resolve(r)
		if err != nil {
			writeErr(w, http.StatusUnauthorized, err.Error())
			return
		}
		if p != nil && p.Via == "session" && !safeMethod(r.Method) {
			if !s.sameOrigin(r) {
				writeErr(w, http.StatusForbidden, "cross-origin request rejected")
				return
			}
			got := r.Header.Get(CSRFHeader)
			if got == "" || subtle.ConstantTimeCompare([]byte(got), []byte(csrf)) != 1 {
				writeErr(w, http.StatusForbidden, "missing or invalid CSRF token")
				return
			}
		}
		if p != nil {
			r = r.WithContext(WithPrincipal(r.Context(), p))
		}
		next.ServeHTTP(w, r)
	})
}

func safeMethod(m string) bool {
	return m == http.MethodGet || m == http.MethodHead || m == http.MethodOptions
}

// sameOrigin checks Origin (or Referer) against BaseURL. Browsers always send
// Origin on unsafe cross-origin requests.
func (s *Service) sameOrigin(r *http.Request) bool {
	o := r.Header.Get("Origin")
	if o == "" {
		ref := r.Header.Get("Referer")
		if ref == "" {
			return true // non-browser client presenting a cookie; CSRF token still required
		}
		u, err := url.Parse(ref)
		if err != nil {
			return false
		}
		o = u.Scheme + "://" + u.Host
	}
	return strings.EqualFold(o, s.cfg.BaseURL.Scheme+"://"+s.cfg.BaseURL.Host)
}

// resolve finds the principal from, in order: bearer token, proxy headers,
// session cookie. An invalid bearer token is an error (not a fallthrough), so
// a misconfigured client fails loudly instead of acting anonymously.
func (s *Service) resolve(r *http.Request) (*Principal, string, error) {
	ctx := r.Context()
	if h := r.Header.Get("Authorization"); h != "" {
		scheme, tok, _ := strings.Cut(h, " ")
		if !strings.EqualFold(scheme, "Bearer") || !strings.HasPrefix(tok, TokenPrefix) {
			return nil, "", errors.New("unsupported Authorization header; use 'Bearer hl_...'")
		}
		t, err := s.store.APITokenByHash(ctx, HashSecret(strings.TrimSpace(tok)))
		if err != nil {
			return nil, "", errors.New("invalid API token")
		}
		if t.RevokedAt != 0 || (t.ExpiresAt != 0 && t.ExpiresAt < time.Now().Unix()) {
			return nil, "", errors.New("API token revoked or expired")
		}
		u, err := s.store.UserByID(ctx, t.UserID)
		if err != nil || u.Disabled {
			return nil, "", errors.New("API token owner is disabled")
		}
		_ = s.store.TouchAPIToken(ctx, t.ID)
		p := newPrincipal(u.ID, u.Username, u.Role, "token", t.Scopes)
		p.TokenID = t.ID
		return p, "", nil
	}

	if s.cfg.Auth.Mode == config.AuthProxy && s.directPeerTrusted(r) {
		if user := strings.TrimSpace(r.Header.Get(s.cfg.Auth.ProxyUserHeader)); user != "" {
			groups := splitGroups(r.Header.Get(s.cfg.Auth.ProxyGroupsHeader))
			role := s.roleForGroups(groups)
			if role == "" {
				return nil, "", errors.New("your account is not in any group mapped to a HopLight role")
			}
			u, err := s.store.UpsertExternalUser(ctx, store.User{
				Username: user, Email: r.Header.Get(s.cfg.Auth.ProxyEmailHeader),
				DisplayName: r.Header.Get(s.cfg.Auth.ProxyNameHeader), Source: "proxy", Role: role,
			})
			if err != nil {
				return nil, "", err
			}
			if u.Disabled {
				return nil, "", errors.New("account disabled")
			}
			// Proxy auth carries no CSRF token; the proxy's own session cookie
			// is what authenticates, so require same-origin on unsafe methods.
			if !safeMethod(r.Method) && !s.sameOrigin(r) {
				return nil, "", errors.New("cross-origin request rejected")
			}
			return newPrincipal(u.ID, u.Username, u.Role, "proxy", nil), "", nil
		}
	}

	c, err := r.Cookie(s.sessionCookieName())
	if err != nil || c.Value == "" {
		return nil, "", nil
	}
	h := HashSecret(c.Value)
	ss, err := s.store.SessionByHash(ctx, h)
	if err != nil {
		return nil, "", nil
	}
	nowTS := time.Now().Unix()
	if ss.ExpiresAt < nowTS || ss.LastSeenAt < nowTS-int64(s.cfg.Auth.SessionIdleTTL.Seconds()) {
		_ = s.store.DeleteSession(ctx, h)
		return nil, "", nil
	}
	u, err := s.store.UserByID(ctx, ss.UserID)
	if err != nil || u.Disabled {
		return nil, "", nil
	}
	s.maybeTouch(ctx, h, nowTS)
	p := newPrincipal(u.ID, u.Username, u.Role, "session", nil)
	p.SessionHash = h
	return p, ss.CSRFToken, nil
}

// StillValid reports whether the credential that produced p would still be
// accepted. Long-lived connections call it, since they are authenticated only
// once by the middleware.
func (s *Service) StillValid(ctx context.Context, p *Principal) bool {
	u, err := s.store.UserByID(ctx, p.UserID)
	if err != nil || u.Disabled || u.Role != p.Role {
		return false
	}
	nowTS := time.Now().Unix()
	switch p.Via {
	case "session":
		ss, err := s.store.SessionByHash(ctx, p.SessionHash)
		return err == nil && ss.ExpiresAt >= nowTS && ss.LastSeenAt >= nowTS-int64(s.cfg.Auth.SessionIdleTTL.Seconds())
	case "token":
		t, err := s.store.APITokenByID(ctx, p.TokenID)
		return err == nil && t.RevokedAt == 0 && (t.ExpiresAt == 0 || t.ExpiresAt >= nowTS)
	}
	return true
}

func (s *Service) maybeTouch(ctx context.Context, h string, t int64) {
	s.touchMu.Lock()
	last := s.lastTouch[h]
	if t-last < 60 {
		s.touchMu.Unlock()
		return
	}
	s.lastTouch[h] = t
	if len(s.lastTouch) > 10000 {
		s.lastTouch = map[string]int64{}
	}
	s.touchMu.Unlock()
	_ = s.store.TouchSession(ctx, h, t)
}

func splitGroups(v string) []string {
	var out []string
	for _, g := range strings.FieldsFunc(v, func(r rune) bool { return r == '|' || r == ',' }) {
		if g = strings.TrimSpace(g); g != "" {
			out = append(out, g)
		}
	}
	return out
}

// roleForGroups maps IdP groups to the highest matching role.
func (s *Service) roleForGroups(groups []string) string {
	has := func(want []string) bool {
		for _, g := range groups {
			for _, w := range want {
				if strings.EqualFold(g, w) {
					return true
				}
			}
		}
		return false
	}
	a := s.cfg.Auth
	switch {
	case has(a.OIDCAdminGroups):
		return RoleAdmin
	case has(a.OIDCOperatorGroups):
		return RoleOperator
	case has(a.OIDCViewerGroups):
		return RoleViewer
	}
	return a.OIDCDefaultRole
}

// StartSession creates a session for user and sets the cookie.
func (s *Service) StartSession(w http.ResponseWriter, r *http.Request, u *store.User) error {
	token := randomString(32)
	csrf := randomString(24)
	t := time.Now().Unix()
	ua := r.UserAgent()
	if len(ua) > 256 {
		ua = ua[:256]
	}
	if err := s.store.CreateSession(r.Context(), store.Session{
		IDHash: HashSecret(token), UserID: u.ID, CSRFToken: csrf, CreatedAt: t,
		ExpiresAt: t + int64(s.cfg.Auth.SessionTTL.Seconds()), LastSeenAt: t,
		IP: s.ClientIP(r).String(), UserAgent: ua,
	}); err != nil {
		return err
	}
	_ = s.store.TouchLogin(r.Context(), u.ID)
	http.SetCookie(w, &http.Cookie{
		Name: s.sessionCookieName(), Value: token, Path: "/", HttpOnly: true,
		Secure: s.cfg.Auth.CookieSecure, SameSite: http.SameSiteLaxMode,
		MaxAge: int(s.cfg.Auth.SessionTTL.Seconds()),
	})
	return nil
}

// EndSession deletes the current session and clears the cookie.
func (s *Service) EndSession(w http.ResponseWriter, r *http.Request) {
	if c, err := r.Cookie(s.sessionCookieName()); err == nil {
		_ = s.store.DeleteSession(r.Context(), HashSecret(c.Value))
	}
	http.SetCookie(w, &http.Cookie{Name: s.sessionCookieName(), Value: "", Path: "/", MaxAge: -1, HttpOnly: true, Secure: s.cfg.Auth.CookieSecure, SameSite: http.SameSiteLaxMode})
}

// CSRFToken returns the CSRF token of the request's session, if any.
func (s *Service) CSRFToken(r *http.Request) string {
	c, err := r.Cookie(s.sessionCookieName())
	if err != nil {
		return ""
	}
	ss, err := s.store.SessionByHash(r.Context(), HashSecret(c.Value))
	if err != nil {
		return ""
	}
	return ss.CSRFToken
}

// LocalLogin verifies a username/password and starts a session.
func (s *Service) LocalLogin(w http.ResponseWriter, r *http.Request, username, password string) (*store.User, error) {
	if !s.cfg.Auth.LocalEnabled() {
		return nil, errors.New("local login is disabled")
	}
	// Accounts are at most 64 bytes; longer names would only fill the limiter.
	if len(username) > maxUsername {
		return nil, errors.New("invalid username or password")
	}
	// The attempt is counted before the password is hashed, so parallel
	// requests cannot all get past the limit.
	ip := limiterAddr(s.ClientIP(r))
	if !s.limiter.take(ip, username) {
		return nil, ErrRateLimited
	}
	u, err := s.store.UserByUsername(r.Context(), username)
	hash := ""
	if err == nil && u.Source == "local" && !u.Disabled {
		hash = u.PasswordHash
	}
	if !VerifyPassword(hash, password) {
		return nil, errors.New("invalid username or password")
	}
	s.limiter.succeed(ip, username)
	return u, s.StartSession(w, r, u)
}

const maxUsername = 64

// ErrRateLimited is returned when too many login attempts were made.
var ErrRateLimited = errors.New("too many login attempts; try again later")

// Require wraps a handler so it runs only for principals holding perm.
func Require(perm Permission, h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		p := FromContext(r.Context())
		if p == nil {
			writeErr(w, http.StatusUnauthorized, "authentication required")
			return
		}
		if !p.Can(perm) {
			writeErr(w, http.StatusForbidden, "missing permission: "+string(perm))
			return
		}
		h(w, r)
	}
}

func writeErr(w http.ResponseWriter, code int, msg string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": msg})
}

// OIDCEnabled reports whether OIDC login is available.
func (s *Service) OIDCEnabled() bool { return s.oidc != nil }

// Mode returns the configured auth mode.
func (s *Service) Mode() config.AuthMode { return s.cfg.Auth.Mode }

// loginLimiter is a fixed-window counter of sign-in attempts. The tight limit
// is per address and username, so one source cannot lock a user out for
// everyone; the per-username limit only slows guessing spread over many
// addresses.
type loginLimiter struct {
	mu       sync.Mutex
	failures map[string]*window
}

type window struct {
	start time.Time
	n     int
}

const (
	limiterWindow  = 15 * time.Minute
	limiterPerIP   = 20
	limiterPerPair = 10
	limiterPerUser = 100
	limiterMaxKeys = 50000
)

func newLoginLimiter() *loginLimiter { return &loginLimiter{failures: map[string]*window{}} }

// limiterAddr is the address an attempt is counted against. One IPv6 host
// usually holds a whole /64.
func limiterAddr(ip netip.Addr) string {
	if ip.Is6() {
		if p, err := ip.Prefix(64); err == nil {
			return p.String()
		}
	}
	return ip.String()
}

func limiterKeys(ip, user string) (byIP, byPair, byUser string) {
	user = strings.ToLower(user)
	return "ip:" + ip, "pair:" + ip + "|" + user, "user:" + user
}

func (l *loginLimiter) count(key string) int {
	w := l.failures[key]
	if w == nil || time.Since(w.start) > limiterWindow {
		return 0
	}
	return w.n
}

// take records an attempt, or reports that a limit is already reached.
func (l *loginLimiter) take(ip, user string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	byIP, byPair, byUser := limiterKeys(ip, user)
	if l.count(byIP) >= limiterPerIP || l.count(byPair) >= limiterPerPair || l.count(byUser) >= limiterPerUser {
		return false
	}
	if len(l.failures) >= limiterMaxKeys {
		l.evict()
	}
	for _, k := range []string{byIP, byPair, byUser} {
		w := l.failures[k]
		if w == nil || time.Since(w.start) > limiterWindow {
			w = &window{start: time.Now()}
			l.failures[k] = w
		}
		w.n++
	}
	return true
}

// evict makes room by dropping expired entries, then the least-used ones, so
// that flooding the map with new keys does not clear the limits already hit.
func (l *loginLimiter) evict() {
	for k, w := range l.failures {
		if time.Since(w.start) > limiterWindow {
			delete(l.failures, k)
		}
	}
	for n := 1; len(l.failures) > limiterMaxKeys*3/4; n++ {
		for k, w := range l.failures {
			if w.n <= n {
				delete(l.failures, k)
			}
		}
	}
}

// succeed takes back the attempt that turned out to be a correct password. The
// rest of the per-address count stays, so one valid account cannot reset
// guesses made against others from the same address.
func (l *loginLimiter) succeed(ip, user string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	byIP, byPair, byUser := limiterKeys(ip, user)
	if w := l.failures[byIP]; w != nil && w.n > 0 {
		w.n--
	}
	delete(l.failures, byPair)
	delete(l.failures, byUser)
}
