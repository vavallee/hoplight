// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package auth

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"path/filepath"
	"testing"
	"time"

	"github.com/vavallee/hoplight/internal/config"
	"github.com/vavallee/hoplight/internal/secretbox"
	"github.com/vavallee/hoplight/internal/store"
)

const testPassword = "a-long-enough-password"

type fixture struct {
	t     *testing.T
	svc   *Service
	st    *store.Store
	cfg   *config.Config
	admin *store.User
	view  *store.User
}

func newFixture(t *testing.T, mutate func(*config.Config)) *fixture {
	t.Helper()
	ctx := context.Background()
	box, err := secretbox.New(make([]byte, 32))
	if err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(ctx, filepath.Join(t.TempDir(), "a.db"), box)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })
	base, _ := url.Parse("https://hop.example.net")
	cfg := &config.Config{
		BaseURL: base,
		Auth: config.AuthConfig{
			Mode: config.AuthLocal, SessionTTL: time.Hour, SessionIdleTTL: 10 * time.Minute, CookieSecure: true,
			ProxyUserHeader: "X-User", ProxyGroupsHeader: "X-Groups", ProxyEmailHeader: "X-Email", ProxyNameHeader: "X-Name",
			OIDCAdminGroups: []string{"mesh-admins"}, OIDCViewerGroups: []string{"mesh-viewers"},
		},
	}
	if mutate != nil {
		mutate(cfg)
	}
	hash, err := HashPassword(testPassword)
	if err != nil {
		t.Fatal(err)
	}
	admin, err := st.UpsertLocalUser(ctx, "admin", hash, RoleAdmin)
	if err != nil {
		t.Fatal(err)
	}
	view, err := st.UpsertLocalUser(ctx, "viewer", hash, RoleViewer)
	if err != nil {
		t.Fatal(err)
	}
	return &fixture{t: t, svc: New(cfg, st, slog.New(slog.NewTextHandler(io.Discard, nil))), st: st, cfg: cfg, admin: admin, view: view}
}

func (f *fixture) request(method, remote string, hdr map[string]string) *http.Request {
	r := httptest.NewRequest(method, "/api/x", nil)
	r.RemoteAddr = remote
	for k, v := range hdr {
		r.Header.Set(k, v)
	}
	return r
}

func (f *fixture) login(username string) (cookie *http.Cookie, csrf string) {
	f.t.Helper()
	w := httptest.NewRecorder()
	r := f.request("POST", "198.51.100.1:4000", nil)
	if _, err := f.svc.LocalLogin(w, r, username, testPassword); err != nil {
		f.t.Fatalf("login: %v", err)
	}
	cookie = w.Result().Cookies()[0]
	r2 := f.request("GET", "198.51.100.1:4000", nil)
	r2.AddCookie(cookie)
	return cookie, f.svc.CSRFToken(r2)
}

// serve runs r through the middleware and returns the status and whether the
// downstream handler saw a principal.
func (f *fixture) serve(r *http.Request) (status int, p *Principal) {
	w := httptest.NewRecorder()
	f.svc.Middleware(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		p = FromContext(r.Context())
	})).ServeHTTP(w, r)
	return w.Code, p
}

func TestLocalLoginAcceptsRightPasswordAndSetsHardenedCookie(t *testing.T) {
	f := newFixture(t, nil)
	w := httptest.NewRecorder()
	u, err := f.svc.LocalLogin(w, f.request("POST", "198.51.100.1:4000", nil), "admin", testPassword)
	if err != nil || u.Username != "admin" {
		t.Fatalf("login: %v", err)
	}
	c := w.Result().Cookies()[0]
	if c.Name != sessionCookieSecure || !c.HttpOnly || !c.Secure || c.SameSite != http.SameSiteLaxMode || c.Path != "/" {
		t.Errorf("cookie not hardened: %+v", c)
	}
	if c.MaxAge != 3600 {
		t.Errorf("cookie MaxAge %d, want session TTL", c.MaxAge)
	}
	ss, err := f.st.SessionByHash(context.Background(), HashSecret(c.Value))
	if err != nil {
		t.Fatalf("session not stored by hash: %v", err)
	}
	if ss.ExpiresAt-ss.CreatedAt != 3600 {
		t.Errorf("session lifetime %d", ss.ExpiresAt-ss.CreatedAt)
	}
}

func TestLocalLoginRefusals(t *testing.T) {
	f := newFixture(t, nil)
	ctx := context.Background()
	if err := f.st.UpdateUser(ctx, f.view.ID, nil, ptr(true)); err != nil {
		t.Fatal(err)
	}
	ext, err := f.st.UpsertExternalUser(ctx, store.User{Username: "sso", Source: "proxy", Role: RoleViewer})
	if err != nil {
		t.Fatal(err)
	}
	if ext.PasswordHash != "" {
		t.Fatal("external user has a password hash")
	}
	cases := map[string][2]string{
		"wrong password":   {"admin", "not-the-password-at-all"},
		"unknown user":     {"nobody", testPassword},
		"disabled user":    {"viewer", testPassword},
		"external user":    {"sso", testPassword},
		"overlong name":    {string(make([]byte, maxUsername+1)), testPassword},
		"empty everything": {"", ""},
	}
	for name, c := range cases {
		w := httptest.NewRecorder()
		if _, err := f.svc.LocalLogin(w, f.request("POST", "198.51.100.1:4000", nil), c[0], c[1]); err == nil {
			t.Errorf("%s: login succeeded", name)
		}
		if len(w.Result().Cookies()) != 0 {
			t.Errorf("%s: a cookie was set", name)
		}
	}
}

func TestLocalLoginErrorDoesNotRevealWhetherTheUserExists(t *testing.T) {
	f := newFixture(t, nil)
	_, e1 := f.svc.LocalLogin(httptest.NewRecorder(), f.request("POST", "198.51.100.1:1", nil), "admin", "wrong-password-xx")
	_, e2 := f.svc.LocalLogin(httptest.NewRecorder(), f.request("POST", "198.51.100.1:1", nil), "ghost", "wrong-password-xx")
	if e1 == nil || e2 == nil || e1.Error() != e2.Error() {
		t.Fatalf("errors differ: %v / %v", e1, e2)
	}
}

func TestLocalLoginDisabledInOIDCOnlyMode(t *testing.T) {
	f := newFixture(t, func(c *config.Config) {
		c.Auth.Mode = config.AuthOIDC
		c.Auth.OIDCIssuer, c.Auth.OIDCClientID = "https://id.example.net", "hoplight"
	})
	if _, err := f.svc.LocalLogin(httptest.NewRecorder(), f.request("POST", "198.51.100.1:1", nil), "admin", testPassword); err == nil {
		t.Fatal("password login worked with local auth disabled")
	}
}

func TestLocalLoginIsRateLimitedPerAddressAndUser(t *testing.T) {
	f := newFixture(t, nil)
	for i := 0; i < limiterPerPair; i++ {
		_, err := f.svc.LocalLogin(httptest.NewRecorder(), f.request("POST", "203.0.113.7:1", nil), "admin", "wrong-password-xx")
		if err == nil || errors.Is(err, ErrRateLimited) {
			t.Fatalf("attempt %d: %v", i+1, err)
		}
	}
	_, err := f.svc.LocalLogin(httptest.NewRecorder(), f.request("POST", "203.0.113.7:1", nil), "admin", testPassword)
	if !errors.Is(err, ErrRateLimited) {
		t.Fatalf("correct password after the limit: %v, want ErrRateLimited", err)
	}
	if _, err := f.svc.LocalLogin(httptest.NewRecorder(), f.request("POST", "198.51.100.9:1", nil), "admin", testPassword); err != nil {
		t.Fatalf("a different address is locked out: %v", err)
	}
}

func TestLimiterSuccessKeepsTheAddressCount(t *testing.T) {
	l := newLoginLimiter()
	for i := 0; i < limiterPerIP-1; i++ {
		l.take("203.0.113.7", "user"+string(rune('a'+i)))
	}
	l.take("203.0.113.7", "admin")
	l.succeed("203.0.113.7", "admin")
	if !l.take("203.0.113.7", "another") {
		t.Fatal("the successful login should free exactly its own attempt")
	}
	if l.take("203.0.113.7", "yetanother") {
		t.Fatal("success reset guesses made against other accounts")
	}
}

func TestLimiterGroupsAnIPv6Host(t *testing.T) {
	a := limiterAddr(netip.MustParseAddr("2001:db8:1:2::1"))
	b := limiterAddr(netip.MustParseAddr("2001:db8:1:2:ffff::9"))
	c := limiterAddr(netip.MustParseAddr("2001:db8:1:3::1"))
	if a != b || a == c {
		t.Fatalf("/64 grouping wrong: %s %s %s", a, b, c)
	}
	if limiterAddr(netip.MustParseAddr("192.0.2.1")) != "192.0.2.1" {
		t.Error("IPv4 should be kept whole")
	}
}

func TestSessionAuthenticatesAndNeedsCSRFForWrites(t *testing.T) {
	f := newFixture(t, nil)
	cookie, csrf := f.login("admin")
	if csrf == "" {
		t.Fatal("no CSRF token")
	}
	get := f.request("GET", "198.51.100.1:1", nil)
	get.AddCookie(cookie)
	if code, p := f.serve(get); code != 200 || p == nil || p.Username != "admin" || p.Via != "session" {
		t.Fatalf("GET: %d %+v", code, p)
	}
	post := func(hdr map[string]string) int {
		r := f.request("POST", "198.51.100.1:1", hdr)
		r.AddCookie(cookie)
		code, _ := f.serve(r)
		return code
	}
	if code := post(nil); code != 403 {
		t.Errorf("POST without CSRF token: %d", code)
	}
	if code := post(map[string]string{CSRFHeader: "wrong"}); code != 403 {
		t.Errorf("POST with wrong CSRF token: %d", code)
	}
	if code := post(map[string]string{CSRFHeader: csrf}); code != 200 {
		t.Errorf("POST with CSRF token: %d", code)
	}
	if code := post(map[string]string{CSRFHeader: csrf, "Origin": "https://evil.example.org"}); code != 403 {
		t.Errorf("cross-origin POST with valid token: %d", code)
	}
	if code := post(map[string]string{CSRFHeader: csrf, "Origin": "https://HOP.example.net"}); code != 200 {
		t.Errorf("same-origin POST: %d", code)
	}
	if code := post(map[string]string{CSRFHeader: csrf, "Referer": "https://evil.example.org/page"}); code != 403 {
		t.Errorf("cross-origin Referer: %d", code)
	}
}

func TestSessionExpiryAbsoluteAndIdle(t *testing.T) {
	f := newFixture(t, nil)
	ctx := context.Background()
	for name, mutate := range map[string]func(*store.Session){
		"absolute expiry": func(s *store.Session) { s.ExpiresAt = time.Now().Unix() - 1 },
		"idle expiry": func(s *store.Session) {
			s.LastSeenAt = time.Now().Unix() - int64(f.cfg.Auth.SessionIdleTTL.Seconds()) - 5
		},
	} {
		cookie, _ := f.login("admin")
		h := HashSecret(cookie.Value)
		ss, _ := f.st.SessionByHash(ctx, h)
		mutate(ss)
		if err := f.st.DeleteSession(ctx, h); err != nil {
			t.Fatal(err)
		}
		if err := f.st.CreateSession(ctx, *ss); err != nil {
			t.Fatal(err)
		}
		r := f.request("GET", "198.51.100.1:1", nil)
		r.AddCookie(cookie)
		if _, p := f.serve(r); p != nil {
			t.Errorf("%s: expired session still authenticates", name)
		}
		if _, err := f.st.SessionByHash(ctx, h); err == nil {
			t.Errorf("%s: expired session not deleted", name)
		}
	}
}

func TestSessionStopsWorkingWhenUserIsDisabledOrLoggedOut(t *testing.T) {
	f := newFixture(t, nil)
	ctx := context.Background()
	cookie, _ := f.login("viewer")
	r := func() *http.Request {
		q := f.request("GET", "198.51.100.1:1", nil)
		q.AddCookie(cookie)
		return q
	}
	if _, p := f.serve(r()); p == nil {
		t.Fatal("session should work")
	}
	if err := f.st.UpdateUser(ctx, f.view.ID, nil, ptr(true)); err != nil {
		t.Fatal(err)
	}
	if _, p := f.serve(r()); p != nil {
		t.Fatal("disabled user keeps access")
	}
	if err := f.st.UpdateUser(ctx, f.view.ID, nil, ptr(false)); err != nil {
		t.Fatal(err)
	}
	w := httptest.NewRecorder()
	f.svc.EndSession(w, r())
	if c := w.Result().Cookies()[0]; c.MaxAge >= 0 || c.Value != "" {
		t.Errorf("logout cookie not cleared: %+v", c)
	}
	if _, p := f.serve(r()); p != nil {
		t.Fatal("session survives logout")
	}
}

func TestUnknownSessionCookieIsAnonymous(t *testing.T) {
	f := newFixture(t, nil)
	r := f.request("GET", "198.51.100.1:1", nil)
	r.AddCookie(&http.Cookie{Name: sessionCookieSecure, Value: "forged"})
	if code, p := f.serve(r); code != 200 || p != nil {
		t.Fatalf("%d %+v", code, p)
	}
	if f.svc.CSRFToken(r) != "" {
		t.Error("CSRF token for a forged session")
	}
}

func TestAPITokenAuthentication(t *testing.T) {
	f := newFixture(t, nil)
	ctx := context.Background()
	mk := func(owner int64, scopes []string, expires int64) string {
		tok, prefix, hash := NewAPIToken()
		if _, err := f.st.CreateAPIToken(ctx, store.APIToken{UserID: owner, Name: "t", Prefix: prefix, Hash: hash, Scopes: scopes, ExpiresAt: expires}); err != nil {
			t.Fatal(err)
		}
		return tok
	}
	bearer := func(tok string) *http.Request {
		return f.request("POST", "198.51.100.1:1", map[string]string{"Authorization": "Bearer " + tok})
	}
	good := mk(f.view.ID, []string{"read", "admin"}, 0)
	code, p := f.serve(bearer(good))
	if code != 200 || p == nil || p.Via != "token" {
		t.Fatalf("valid token: %d %+v", code, p)
	}
	if p.Can(PermAdmin) || !p.Can(PermRead) {
		t.Errorf("viewer token scope escalated: %v", p.Permissions())
	}
	if code, _ := f.serve(bearer(mk(f.admin.ID, []string{"read"}, time.Now().Unix()-10))); code != 401 {
		t.Errorf("expired token: %d", code)
	}
	if code, _ := f.serve(bearer("hl_doesnotexist")); code != 401 {
		t.Errorf("unknown token: %d", code)
	}
	for _, h := range []string{"Basic dXNlcjpwYXNz", "Bearer not-a-hoplight-token", "hl_abc"} {
		if code, _ := f.serve(f.request("GET", "198.51.100.1:1", map[string]string{"Authorization": h})); code != 401 {
			t.Errorf("Authorization %q: %d", h, code)
		}
	}
	revoked := mk(f.admin.ID, nil, 0)
	tk, _ := f.st.APITokenByHash(ctx, HashSecret(revoked))
	if err := f.st.RevokeAPIToken(ctx, tk.ID); err != nil {
		t.Fatal(err)
	}
	if code, _ := f.serve(bearer(revoked)); code != 401 {
		t.Errorf("revoked token: %d", code)
	}
	if err := f.st.UpdateUser(ctx, f.view.ID, nil, ptr(true)); err != nil {
		t.Fatal(err)
	}
	if code, _ := f.serve(bearer(good)); code != 401 {
		t.Errorf("token of a disabled user: %d", code)
	}
}

func TestBadBearerTokenDoesNotFallBackToTheSessionCookie(t *testing.T) {
	f := newFixture(t, nil)
	cookie, _ := f.login("admin")
	r := f.request("GET", "198.51.100.1:1", map[string]string{"Authorization": "Bearer hl_wrong"})
	r.AddCookie(cookie)
	if code, _ := f.serve(r); code != 401 {
		t.Fatalf("got %d; a bad token must fail loudly", code)
	}
}

func TestProxyModeTrustsHeadersOnlyFromTrustedPeers(t *testing.T) {
	f := newFixture(t, func(c *config.Config) {
		c.Auth.Mode = config.AuthProxy
		c.TrustedProxies = []netip.Prefix{netip.MustParsePrefix("192.0.2.0/24")}
	})
	hdr := map[string]string{"X-User": "carol", "X-Groups": "mesh-viewers|other", "X-Email": "carol@example.net"}
	code, p := f.serve(f.request("GET", "192.0.2.5:1", hdr))
	if code != 200 || p == nil || p.Username != "carol" || p.Via != "proxy" || p.Role != RoleViewer {
		t.Fatalf("trusted proxy: %d %+v", code, p)
	}
	if _, p := f.serve(f.request("GET", "203.0.113.5:1", hdr)); p != nil {
		t.Fatal("identity headers honoured from an untrusted peer")
	}
	adminHdr := map[string]string{"X-User": "dave", "X-Groups": "MESH-ADMINS, mesh-viewers"}
	if _, p := f.serve(f.request("GET", "192.0.2.5:1", adminHdr)); p == nil || p.Role != RoleAdmin {
		t.Fatalf("highest group should win: %+v", p)
	}
	if code, _ := f.serve(f.request("GET", "192.0.2.5:1", map[string]string{"X-User": "eve", "X-Groups": "unmapped"})); code != 401 {
		t.Errorf("user in no mapped group: %d", code)
	}
	cross := f.request("POST", "192.0.2.5:1", mergeHdr(hdr, map[string]string{"Origin": "https://evil.example.org"}))
	if code, _ := f.serve(cross); code != 401 {
		t.Errorf("cross-origin write through proxy auth: %d", code)
	}
}

func TestProxyModeDoesNotLetHeadersChangeADisabledAccount(t *testing.T) {
	f := newFixture(t, func(c *config.Config) {
		c.Auth.Mode = config.AuthProxy
		c.TrustedProxies = []netip.Prefix{netip.MustParsePrefix("192.0.2.0/24")}
	})
	hdr := map[string]string{"X-User": "carol", "X-Groups": "mesh-viewers"}
	f.serve(f.request("GET", "192.0.2.5:1", hdr))
	u, err := f.st.UserByUsername(context.Background(), "carol")
	if err != nil {
		t.Fatal(err)
	}
	if err := f.st.UpdateUser(context.Background(), u.ID, nil, ptr(true)); err != nil {
		t.Fatal(err)
	}
	if code, _ := f.serve(f.request("GET", "192.0.2.5:1", hdr)); code != 401 {
		t.Fatalf("disabled proxy user: %d", code)
	}
}

func TestClientIPHonoursForwardedForOnlyThroughTrustedProxies(t *testing.T) {
	f := newFixture(t, func(c *config.Config) {
		c.TrustedProxies = []netip.Prefix{netip.MustParsePrefix("192.0.2.0/24")}
	})
	cases := []struct {
		name, remote, xff, want string
	}{
		{"direct peer", "203.0.113.5:99", "", "203.0.113.5"},
		{"spoofed header from untrusted peer", "203.0.113.5:99", "10.9.9.9", "203.0.113.5"},
		{"trusted proxy passes the client", "192.0.2.5:99", "198.51.100.8", "198.51.100.8"},
		{"client-supplied prefix is ignored", "192.0.2.5:99", "10.9.9.9, 198.51.100.8", "198.51.100.8"},
		{"chain of trusted proxies", "192.0.2.5:99", "198.51.100.8, 192.0.2.6", "198.51.100.8"},
		{"garbage hop", "192.0.2.5:99", "not-an-ip", "192.0.2.5"},
		{"mapped IPv4", "[::ffff:203.0.113.5]:99", "", "203.0.113.5"},
		{"no port", "203.0.113.5", "", "203.0.113.5"},
	}
	for _, c := range cases {
		hdr := map[string]string{}
		if c.xff != "" {
			hdr["X-Forwarded-For"] = c.xff
		}
		if got := f.svc.ClientIP(f.request("GET", c.remote, hdr)); got.String() != c.want {
			t.Errorf("%s: %s, want %s", c.name, got, c.want)
		}
	}
	if f.svc.ClientIP(f.request("GET", "garbage", nil)).IsValid() {
		t.Error("unparseable peer should give an invalid address")
	}
}

func TestStillValid(t *testing.T) {
	f := newFixture(t, nil)
	ctx := context.Background()
	cookie, _ := f.login("viewer")
	r := f.request("GET", "198.51.100.1:1", nil)
	r.AddCookie(cookie)
	_, p := f.serve(r)
	if !f.svc.StillValid(ctx, p) {
		t.Fatal("fresh session reported invalid")
	}
	role := RoleAdmin
	if err := f.st.UpdateUser(ctx, f.view.ID, &role, nil); err != nil {
		t.Fatal(err)
	}
	if f.svc.StillValid(ctx, p) {
		t.Error("a role change should invalidate long-lived connections")
	}
	role = RoleViewer
	_ = f.st.UpdateUser(ctx, f.view.ID, &role, nil)
	if !f.svc.StillValid(ctx, p) {
		t.Fatal("restored role should be valid again")
	}
	if err := f.st.DeleteSession(ctx, p.SessionHash); err != nil {
		t.Fatal(err)
	}
	if f.svc.StillValid(ctx, p) {
		t.Error("deleted session still valid")
	}
}

func TestRequire(t *testing.T) {
	ran := false
	h := Require(PermAdmin, func(http.ResponseWriter, *http.Request) { ran = true })
	do := func(p *Principal) int {
		ran = false
		r := httptest.NewRequest("GET", "/", nil)
		if p != nil {
			r = r.WithContext(WithPrincipal(r.Context(), p))
		}
		w := httptest.NewRecorder()
		h(w, r)
		return w.Code
	}
	if code := do(nil); code != 401 || ran {
		t.Errorf("anonymous: %d ran=%v", code, ran)
	}
	if code := do(newPrincipal(1, "v", RoleViewer, "session", nil)); code != 403 || ran {
		t.Errorf("viewer: %d ran=%v", code, ran)
	}
	if code := do(newPrincipal(1, "a", RoleAdmin, "session", nil)); code != 200 || !ran {
		t.Errorf("admin: %d ran=%v", code, ran)
	}
}

func TestBootstrapRules(t *testing.T) {
	ctx := context.Background()
	t.Run("local mode with no admin and no password refuses to start", func(t *testing.T) {
		f := newFixture(t, nil)
		if err := f.st.DeleteUser(ctx, f.admin.ID); err != nil {
			t.Fatal(err)
		}
		if err := f.svc.Bootstrap(ctx); err == nil {
			t.Fatal("started with no way to sign in")
		}
	})
	t.Run("local mode with an admin and no password starts", func(t *testing.T) {
		if err := newFixture(t, nil).svc.Bootstrap(ctx); err != nil {
			t.Fatal(err)
		}
	})
	t.Run("creates the admin with the password", func(t *testing.T) {
		f := newFixture(t, func(c *config.Config) { c.Auth.BootstrapAdminPassword = "bootstrap-password-1" })
		if err := f.st.DeleteUser(ctx, f.admin.ID); err != nil {
			t.Fatal(err)
		}
		if err := f.svc.Bootstrap(ctx); err != nil {
			t.Fatal(err)
		}
		u, err := f.st.UserByUsername(ctx, "admin")
		if err != nil || u.Role != RoleAdmin || !VerifyPassword(u.PasswordHash, "bootstrap-password-1") {
			t.Fatalf("admin not created correctly: %v %+v", err, u)
		}
	})
	t.Run("a weak bootstrap password is refused", func(t *testing.T) {
		f := newFixture(t, func(c *config.Config) { c.Auth.BootstrapAdminPassword = "short" })
		_ = f.st.DeleteUser(ctx, f.admin.ID)
		if err := f.svc.Bootstrap(ctx); err == nil {
			t.Fatal("short password accepted")
		}
	})
	t.Run("ignored when local auth is disabled", func(t *testing.T) {
		f := newFixture(t, func(c *config.Config) {
			c.Auth.Mode = config.AuthProxy
			c.Auth.BootstrapAdminPassword = "bootstrap-password-1"
		})
		_ = f.st.DeleteUser(ctx, f.admin.ID)
		if err := f.svc.Bootstrap(ctx); err != nil {
			t.Fatal(err)
		}
		if _, err := f.st.UserByUsername(ctx, "admin"); err == nil {
			t.Fatal("admin created although local auth is off")
		}
	})
}

func TestRoleForGroups(t *testing.T) {
	f := newFixture(t, func(c *config.Config) {
		c.Auth.OIDCOperatorGroups = []string{"ops"}
		c.Auth.OIDCDefaultRole = RoleViewer
	})
	for _, c := range []struct {
		groups []string
		want   string
	}{
		{[]string{"mesh-viewers", "ops", "mesh-admins"}, RoleAdmin},
		{[]string{"OPS"}, RoleOperator},
		{[]string{"mesh-viewers"}, RoleViewer},
		{[]string{"strangers"}, RoleViewer},
		{nil, RoleViewer},
	} {
		if got := f.svc.roleForGroups(c.groups); got != c.want {
			t.Errorf("%v: %q, want %q", c.groups, got, c.want)
		}
	}
	f.cfg.Auth.OIDCDefaultRole = ""
	if got := f.svc.roleForGroups([]string{"strangers"}); got != "" {
		t.Errorf("no default role should deny, got %q", got)
	}
}

func ptr[T any](v T) *T { return &v }

func mergeHdr(a, b map[string]string) map[string]string {
	out := map[string]string{}
	for k, v := range a {
		out[k] = v
	}
	for k, v := range b {
		out[k] = v
	}
	return out
}
