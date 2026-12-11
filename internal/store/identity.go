// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"regexp"
	"strings"
	"time"
)

// ErrNotFound is returned when a row does not exist.
var ErrNotFound = errors.New("not found")

// User is an account.
type User struct {
	ID           int64  `json:"id"`
	Username     string `json:"username"`
	Email        string `json:"email"`
	DisplayName  string `json:"display_name"`
	Source       string `json:"source"`
	OIDCIssuer   string `json:"-"`
	OIDCSubject  string `json:"-"`
	PasswordHash string `json:"-"`
	Role         string `json:"role"`
	Disabled     bool   `json:"disabled"`
	CreatedAt    int64  `json:"created_at"`
	LastLoginAt  int64  `json:"last_login_at"`
}

const userCols = `id, username, email, display_name, source, oidc_issuer, oidc_subject, password_hash, role, disabled, created_at, last_login_at`

func scanUser(row interface{ Scan(...any) error }) (*User, error) {
	var u User
	err := row.Scan(&u.ID, &u.Username, &u.Email, &u.DisplayName, &u.Source, &u.OIDCIssuer, &u.OIDCSubject, &u.PasswordHash, &u.Role, &u.Disabled, &u.CreatedAt, &u.LastLoginAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return &u, err
}

// UserByID loads a user.
func (s *Store) UserByID(ctx context.Context, id int64) (*User, error) {
	return scanUser(s.DB.QueryRowContext(ctx, `SELECT `+userCols+` FROM users WHERE id = ?`, id))
}

// UserByUsername loads a user by username.
func (s *Store) UserByUsername(ctx context.Context, username string) (*User, error) {
	return scanUser(s.DB.QueryRowContext(ctx, `SELECT `+userCols+` FROM users WHERE username = ?`, username))
}

// ListUsers returns all users.
func (s *Store) ListUsers(ctx context.Context) ([]User, error) {
	rows, err := s.DB.QueryContext(ctx, `SELECT `+userCols+` FROM users ORDER BY username`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []User
	for rows.Next() {
		u, err := scanUser(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *u)
	}
	return out, rows.Err()
}

// UpsertExternalUser creates or updates a user from an external identity
// (OIDC or proxy headers). Role is re-derived on every login so group changes
// at the IdP take effect at next sign-in.
func (s *Store) UpsertExternalUser(ctx context.Context, u User) (*User, error) {
	ts := now().Unix()
	// A proxy identity is the name the proxy sends. It is stored apart from
	// username, which may carry a suffix to avoid a clash with another account.
	if u.Source == "proxy" {
		u.OIDCIssuer, u.OIDCSubject = "proxy", u.Username
	}
	existing, err := s.externalUser(ctx, u)
	if err != nil && !errors.Is(err, ErrNotFound) {
		return nil, err
	}
	if err == nil {
		_, err = s.DB.ExecContext(ctx, `UPDATE users SET email = ?, display_name = ?, role = ?, last_login_at = ? WHERE id = ?`, u.Email, u.DisplayName, u.Role, ts, existing.ID)
		if err != nil {
			return nil, err
		}
		return s.UserByID(ctx, existing.ID)
	}
	// A local or other-source account may already hold this username; keep
	// identities separate rather than merging them.
	var username string
	for i := 1; ; i++ {
		switch i {
		case 1:
			username = u.Username
		case 2:
			username = u.Username + "-" + u.Source
		default:
			username = u.Username + "-" + u.Source + "-" + itoa(i)
		}
		var n int
		if err := s.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM users WHERE username = ?`, username).Scan(&n); err != nil {
			return nil, err
		}
		if n == 0 {
			break
		}
	}
	res, err := s.DB.ExecContext(ctx, `INSERT INTO users(username, email, display_name, source, oidc_issuer, oidc_subject, role, created_at, last_login_at) VALUES (?,?,?,?,?,?,?,?,?)`,
		username, u.Email, u.DisplayName, u.Source, u.OIDCIssuer, u.OIDCSubject, u.Role, ts, ts)
	if err != nil {
		// A concurrent first request for the same identity may have won.
		if won, lerr := s.externalUser(ctx, u); lerr == nil {
			return won, nil
		}
		return nil, err
	}
	id, _ := res.LastInsertId()
	return s.UserByID(ctx, id)
}

// externalUser finds the account of an external identity.
func (s *Store) externalUser(ctx context.Context, u User) (*User, error) {
	found, err := scanUser(s.DB.QueryRowContext(ctx, `SELECT `+userCols+` FROM users WHERE source = ? AND oidc_issuer = ? AND oidc_subject = ?`, u.Source, u.OIDCIssuer, u.OIDCSubject))
	if !errors.Is(err, ErrNotFound) {
		return found, err
	}
	// Proxy accounts created before the identity was stored have no subject,
	// and their username is the name the proxy sent unless a suffix was added.
	if u.Source != "proxy" {
		return nil, ErrNotFound
	}
	// A suffix was only added when the plain name was taken. If it is, such a
	// row may belong to the plain name's holder and is not handed over.
	if m := proxySuffix.FindStringSubmatch(u.Username); m != nil {
		if _, err := s.UserByUsername(ctx, m[1]); !errors.Is(err, ErrNotFound) {
			if err != nil {
				return nil, err
			}
			return nil, ErrNotFound
		}
	}
	found, err = scanUser(s.DB.QueryRowContext(ctx, `SELECT `+userCols+` FROM users WHERE source = 'proxy' AND oidc_subject = '' AND username = ?`, u.Username))
	if err != nil {
		return nil, err
	}
	_, err = s.DB.ExecContext(ctx, `UPDATE users SET oidc_issuer = ?, oidc_subject = ? WHERE id = ?`, u.OIDCIssuer, u.OIDCSubject, found.ID)
	return found, err
}

var proxySuffix = regexp.MustCompile(`^(.+)-proxy(-[0-9]+)?$`)

func itoa(i int) string {
	b, _ := json.Marshal(i)
	return string(b)
}

// UpsertLocalUser creates or updates a local account's password and role.
func (s *Store) UpsertLocalUser(ctx context.Context, username, passwordHash, role string) (*User, error) {
	ts := now().Unix()
	_, err := s.DB.ExecContext(ctx, `INSERT INTO users(username, source, password_hash, role, created_at) VALUES (?, 'local', ?, ?, ?)
		ON CONFLICT(username) DO UPDATE SET password_hash = excluded.password_hash, role = excluded.role WHERE users.source = 'local'`,
		username, passwordHash, role, ts)
	if err != nil {
		return nil, err
	}
	return s.UserByUsername(ctx, username)
}

// UpdateUser changes role/disabled/display fields.
func (s *Store) UpdateUser(ctx context.Context, id int64, role *string, disabled *bool) error {
	if role != nil {
		if _, err := s.DB.ExecContext(ctx, `UPDATE users SET role = ? WHERE id = ?`, *role, id); err != nil {
			return err
		}
	}
	if disabled != nil {
		if _, err := s.DB.ExecContext(ctx, `UPDATE users SET disabled = ? WHERE id = ?`, *disabled, id); err != nil {
			return err
		}
		if *disabled {
			if _, err := s.DB.ExecContext(ctx, `DELETE FROM sessions WHERE user_id = ?`, id); err != nil {
				return err
			}
		}
	}
	return nil
}

// SetPassword updates a local user's password hash and revokes sessions.
func (s *Store) SetPassword(ctx context.Context, id int64, hash string) error {
	if _, err := s.DB.ExecContext(ctx, `UPDATE users SET password_hash = ? WHERE id = ? AND source = 'local'`, hash, id); err != nil {
		return err
	}
	_, err := s.DB.ExecContext(ctx, `DELETE FROM sessions WHERE user_id = ?`, id)
	return err
}

// TouchLogin records a successful login.
func (s *Store) TouchLogin(ctx context.Context, id int64) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE users SET last_login_at = ? WHERE id = ?`, now().Unix(), id)
	return err
}

// DeleteUser removes a user and, by cascade, their sessions and tokens.
func (s *Store) DeleteUser(ctx context.Context, id int64) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM users WHERE id = ?`, id)
	return err
}

// CountAdmins counts enabled admins.
func (s *Store) CountAdmins(ctx context.Context) (int, error) {
	var n int
	err := s.DB.QueryRowContext(ctx, `SELECT COUNT(*) FROM users WHERE role = 'admin' AND disabled = 0`).Scan(&n)
	return n, err
}

// Session is a browser session.
type Session struct {
	IDHash     string
	UserID     int64
	CSRFToken  string
	CreatedAt  int64
	ExpiresAt  int64
	LastSeenAt int64
	IP         string
	UserAgent  string
}

// CreateSession stores a session.
func (s *Store) CreateSession(ctx context.Context, ss Session) error {
	_, err := s.DB.ExecContext(ctx, `INSERT INTO sessions(id_hash, user_id, csrf_token, created_at, expires_at, last_seen_at, ip, user_agent) VALUES (?,?,?,?,?,?,?,?)`,
		ss.IDHash, ss.UserID, ss.CSRFToken, ss.CreatedAt, ss.ExpiresAt, ss.LastSeenAt, ss.IP, ss.UserAgent)
	return err
}

// SessionByHash loads a session.
func (s *Store) SessionByHash(ctx context.Context, h string) (*Session, error) {
	var ss Session
	err := s.DB.QueryRowContext(ctx, `SELECT id_hash, user_id, csrf_token, created_at, expires_at, last_seen_at, ip, user_agent FROM sessions WHERE id_hash = ?`, h).
		Scan(&ss.IDHash, &ss.UserID, &ss.CSRFToken, &ss.CreatedAt, &ss.ExpiresAt, &ss.LastSeenAt, &ss.IP, &ss.UserAgent)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return &ss, err
}

// TouchSession updates last_seen_at.
func (s *Store) TouchSession(ctx context.Context, h string, t int64) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE sessions SET last_seen_at = ? WHERE id_hash = ?`, t, h)
	return err
}

// DeleteSession removes one session.
func (s *Store) DeleteSession(ctx context.Context, h string) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM sessions WHERE id_hash = ?`, h)
	return err
}

// PurgeSessions removes expired sessions.
func (s *Store) PurgeSessions(ctx context.Context, idleBefore int64) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM sessions WHERE expires_at < ? OR last_seen_at < ?`, now().Unix(), idleBefore)
	return err
}

// APIToken is a personal access token.
type APIToken struct {
	ID         int64    `json:"id"`
	UserID     int64    `json:"user_id"`
	Username   string   `json:"username,omitempty"`
	Name       string   `json:"name"`
	Prefix     string   `json:"prefix"`
	Hash       string   `json:"-"`
	Scopes     []string `json:"scopes"`
	CreatedAt  int64    `json:"created_at"`
	ExpiresAt  int64    `json:"expires_at"`
	LastUsedAt int64    `json:"last_used_at"`
	RevokedAt  int64    `json:"revoked_at"`
}

// CreateAPIToken stores a token.
func (s *Store) CreateAPIToken(ctx context.Context, t APIToken) (int64, error) {
	res, err := s.DB.ExecContext(ctx, `INSERT INTO api_tokens(user_id, name, prefix, hash, scopes, created_at, expires_at) VALUES (?,?,?,?,?,?,?)`,
		t.UserID, t.Name, t.Prefix, t.Hash, strings.Join(t.Scopes, " "), now().Unix(), t.ExpiresAt)
	if err != nil {
		return 0, err
	}
	return res.LastInsertId()
}

func scanToken(row interface{ Scan(...any) error }) (*APIToken, error) {
	var t APIToken
	var scopes string
	err := row.Scan(&t.ID, &t.UserID, &t.Username, &t.Name, &t.Prefix, &t.Hash, &scopes, &t.CreatedAt, &t.ExpiresAt, &t.LastUsedAt, &t.RevokedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	t.Scopes = strings.Fields(scopes)
	return &t, err
}

const tokenSelect = `SELECT t.id, t.user_id, u.username, t.name, t.prefix, t.hash, t.scopes, t.created_at, t.expires_at, t.last_used_at, t.revoked_at FROM api_tokens t JOIN users u ON u.id = t.user_id`

// APITokenByHash looks a token up by its hash.
func (s *Store) APITokenByHash(ctx context.Context, h string) (*APIToken, error) {
	return scanToken(s.DB.QueryRowContext(ctx, tokenSelect+` WHERE t.hash = ?`, h))
}

// ListAPITokens lists tokens; userID 0 lists all.
func (s *Store) ListAPITokens(ctx context.Context, userID int64) ([]APIToken, error) {
	q := tokenSelect
	args := []any{}
	if userID != 0 {
		q += ` WHERE t.user_id = ?`
		args = append(args, userID)
	}
	rows, err := s.DB.QueryContext(ctx, q+` ORDER BY t.created_at DESC`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []APIToken
	for rows.Next() {
		t, err := scanToken(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *t)
	}
	return out, rows.Err()
}

// APITokenByID loads one token.
func (s *Store) APITokenByID(ctx context.Context, id int64) (*APIToken, error) {
	return scanToken(s.DB.QueryRowContext(ctx, tokenSelect+` WHERE t.id = ?`, id))
}

// RevokeAPIToken marks a token revoked.
func (s *Store) RevokeAPIToken(ctx context.Context, id int64) error {
	_, err := s.DB.ExecContext(ctx, `UPDATE api_tokens SET revoked_at = ? WHERE id = ? AND revoked_at = 0`, now().Unix(), id)
	return err
}

// TouchAPIToken records last use, at most once a minute per token.
func (s *Store) TouchAPIToken(ctx context.Context, id int64) error {
	t := now().Unix()
	_, err := s.DB.ExecContext(ctx, `UPDATE api_tokens SET last_used_at = ? WHERE id = ? AND last_used_at < ?`, t, id, t-60)
	return err
}

// AuditEntry is one audit record.
type AuditEntry struct {
	ID      int64           `json:"id"`
	TS      int64           `json:"ts"`
	UserID  *int64          `json:"user_id"`
	Actor   string          `json:"actor"`
	Action  string          `json:"action"`
	Target  string          `json:"target"`
	Detail  json.RawMessage `json:"detail"`
	IP      string          `json:"ip"`
	Outcome string          `json:"outcome"`
}

// Audit appends an audit record.
func (s *Store) Audit(ctx context.Context, e AuditEntry) error {
	if len(e.Detail) == 0 {
		e.Detail = json.RawMessage("{}")
	}
	if e.Outcome == "" {
		e.Outcome = "ok"
	}
	_, err := s.DB.ExecContext(ctx, `INSERT INTO audit_log(ts, user_id, actor, action, target, detail, ip, outcome) VALUES (?,?,?,?,?,?,?,?)`,
		now().UnixMilli(), e.UserID, e.Actor, e.Action, e.Target, string(e.Detail), e.IP, e.Outcome)
	return err
}

// ListAudit returns audit entries newest first.
func (s *Store) ListAudit(ctx context.Context, beforeID int64, limit int, action string) ([]AuditEntry, error) {
	if limit <= 0 || limit > 500 {
		limit = 100
	}
	q := `SELECT id, ts, user_id, actor, action, target, detail, ip, outcome FROM audit_log WHERE 1=1`
	args := []any{}
	if beforeID > 0 {
		q += ` AND id < ?`
		args = append(args, beforeID)
	}
	if action != "" {
		q += ` AND action LIKE ?`
		args = append(args, action+"%")
	}
	q += ` ORDER BY id DESC LIMIT ?`
	args = append(args, limit)
	rows, err := s.DB.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []AuditEntry
	for rows.Next() {
		var e AuditEntry
		var d string
		if err := rows.Scan(&e.ID, &e.TS, &e.UserID, &e.Actor, &e.Action, &e.Target, &d, &e.IP, &e.Outcome); err != nil {
			return nil, err
		}
		e.Detail = json.RawMessage(d)
		out = append(out, e)
	}
	return out, rows.Err()
}

// PurgeAudit deletes audit entries older than the cutoff.
func (s *Store) PurgeAudit(ctx context.Context, before time.Time) error {
	_, err := s.DB.ExecContext(ctx, `DELETE FROM audit_log WHERE ts < ?`, before.UnixMilli())
	return err
}
