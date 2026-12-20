// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package fanout

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/vavallee/hoplight/internal/tsdb"
)

// pointSink is an integration that stores metrics rather than forwarding
// events: it receives time-series points in batches.
type pointSink interface {
	sink
	measurements() []string
	writePoints(ctx context.Context, pts []tsdb.Point) error
	// test checks the destination: credentials, database and table.
	test(ctx context.Context) error
}

// metricsCommon is the configuration shared by the metrics exporters.
type metricsCommon struct {
	// Measurements limits the export; empty exports every measurement.
	Measurements []string `json:"measurements,omitempty"`
}

func (c metricsCommon) validate() error {
	for _, m := range c.Measurements {
		if !isMeasurement(m) {
			return fmt.Errorf("unknown measurement %q; valid: %v", m, tsdb.Measurements)
		}
	}
	return nil
}

func isMeasurement(m string) bool {
	for _, v := range tsdb.Measurements {
		if v == m {
			return true
		}
	}
	return false
}

// pointSinks never receive events.
func (metricsCommon) common() Common                           { return Common{} }
func (metricsCommon) deliver(context.Context, *Envelope) error { return nil }
func (c metricsCommon) measurements() []string                 { return c.Measurements }

// --- InfluxDB ----------------------------------------------------------------

// InfluxConfig writes line protocol over HTTP. With Bucket set it uses the
// InfluxDB v2 API (also served by InfluxDB 3); with Database set, the v1 API
// (InfluxDB 1.x, and InfluxDB 3's compatibility endpoint). Token is sent as
// "Authorization: Token"; Username and Password as basic auth on the v1 API.
type InfluxConfig struct {
	metricsCommon
	URL      string `json:"url"`
	Org      string `json:"org,omitempty"`
	Bucket   string `json:"bucket,omitempty"`
	Database string `json:"database,omitempty"`
	Token    string `json:"token,omitempty"`
	Username string `json:"username,omitempty"`
	Password string `json:"password,omitempty"`
}

type influx struct {
	metricsCommon
	cfg    InfluxConfig
	write  *url.URL
	client *http.Client
}

// influxPrefix keeps HopLight's measurements apart from others in a shared
// bucket.
const influxPrefix = "hoplight_"

func newInflux(raw json.RawMessage, p Policy) (*influx, error) {
	var c InfluxConfig
	if err := strictUnmarshal(raw, &c); err != nil {
		return nil, err
	}
	if err := c.validate(); err != nil {
		return nil, err
	}
	u, err := ValidateURL(c.URL, "https", "http")
	if err != nil {
		return nil, err
	}
	q := url.Values{"precision": {"ms"}}
	switch {
	case c.Bucket != "" && c.Database != "":
		return nil, errors.New("set bucket (InfluxDB 2 and 3) or database (InfluxDB 1), not both")
	case c.Bucket != "":
		u = u.JoinPath("api/v2/write")
		q.Set("bucket", c.Bucket)
		if c.Org != "" {
			q.Set("org", c.Org)
		}
		if c.Username != "" || c.Password != "" {
			return nil, errors.New("the InfluxDB 2 API takes a token, not a username and password")
		}
	case c.Database != "":
		u = u.JoinPath("write")
		q.Set("db", c.Database)
		if c.Token != "" && c.Username != "" {
			return nil, errors.New("set a token or a username and password, not both")
		}
	default:
		return nil, errors.New("set bucket (InfluxDB 2 and 3) or database (InfluxDB 1)")
	}
	u.RawQuery = q.Encode()
	return &influx{metricsCommon: c.metricsCommon, cfg: c, write: u, client: p.HTTPClient(30 * time.Second)}, nil
}

func (s *influx) host() string { return s.write.Hostname() }
func (s *influx) close()       { s.client.CloseIdleConnections() }

func (s *influx) writePoints(ctx context.Context, pts []tsdb.Point) error {
	// Bodies stay under a few megabytes: 5000 lines at a time.
	for len(pts) > 0 {
		n := min(len(pts), 5000)
		var lines []byte
		for _, p := range pts[:n] {
			lines = tsdb.AppendLine(lines, influxPrefix, p)
		}
		if len(lines) > 0 {
			if err := s.post(ctx, lines); err != nil {
				return err
			}
		}
		pts = pts[n:]
	}
	return nil
}

func (s *influx) post(ctx context.Context, lines []byte) error {
	var body bytes.Buffer
	zw := gzip.NewWriter(&body)
	_, _ = zw.Write(lines)
	_ = zw.Close()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.write.String(), &body)
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "text/plain; charset=utf-8")
	req.Header.Set("Content-Encoding", "gzip")
	req.Header.Set("User-Agent", "HopLight")
	switch {
	case s.cfg.Token != "":
		req.Header.Set("Authorization", "Token "+s.cfg.Token)
	case s.cfg.Username != "":
		req.SetBasicAuth(s.cfg.Username, s.cfg.Password)
	}
	resp, err := s.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	msg, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
	if resp.StatusCode/100 != 2 {
		return fmt.Errorf("influxdb answered %s: %s", resp.Status, strings.TrimSpace(string(msg)))
	}
	return nil
}

// test writes one point to hoplight_test, the only way to check write
// access that works on every InfluxDB version.
func (s *influx) test(ctx context.Context) error {
	return s.writePoints(ctx, []tsdb.Point{{Measurement: "test", Tags: map[string]string{}, Fields: map[string]float64{"ok": 1}, Time: time.Now()}})
}

// --- PostgreSQL --------------------------------------------------------------

// PostgresConfig writes one row per field into a narrow table:
//
//	time timestamptz, measurement text, field text, value double precision, tags jsonb
//
// HopLight creates the table and an index if they do not exist. With
// Timescale set, the table is made a TimescaleDB hypertable (the extension
// must already be installed in the database).
type PostgresConfig struct {
	metricsCommon
	Host      string `json:"host"`
	Port      int    `json:"port,omitempty"`
	Database  string `json:"database"`
	User      string `json:"user"`
	Password  string `json:"password,omitempty"`
	SSLMode   string `json:"sslmode,omitempty"` // disable, require (default), verify-ca, verify-full
	Schema    string `json:"schema,omitempty"`  // default public
	Table     string `json:"table,omitempty"`   // default hoplight_metrics
	Timescale bool   `json:"timescale,omitempty"`
}

var sqlIdent = regexp.MustCompile(`^[a-z_][a-z0-9_]{0,47}$`)

type postgres struct {
	metricsCommon
	cfg    PostgresConfig
	conn   *pgx.ConnConfig
	table  pgx.Identifier
	policy Policy

	db    *pgx.Conn
	ready bool
}

func newPostgres(raw json.RawMessage, p Policy) (*postgres, error) {
	var c PostgresConfig
	if err := strictUnmarshal(raw, &c); err != nil {
		return nil, err
	}
	if err := c.validate(); err != nil {
		return nil, err
	}
	if c.Host == "" || c.Database == "" || c.User == "" {
		return nil, errors.New("host, database and user are required")
	}
	if strings.ContainsAny(c.Host, "/,") || net.ParseIP(c.Host) == nil && !validHostname(c.Host) {
		return nil, fmt.Errorf("invalid host %q", c.Host)
	}
	if c.Port == 0 {
		c.Port = 5432
	}
	if c.Port < 1 || c.Port > 65535 {
		return nil, fmt.Errorf("invalid port %d", c.Port)
	}
	if c.SSLMode == "" {
		c.SSLMode = "require"
	}
	switch c.SSLMode {
	case "disable", "require", "verify-ca", "verify-full":
	default:
		return nil, fmt.Errorf("sslmode must be disable, require, verify-ca or verify-full, got %q", c.SSLMode)
	}
	if c.Schema == "" {
		c.Schema = "public"
	}
	if c.Table == "" {
		c.Table = "hoplight_metrics"
	}
	if !sqlIdent.MatchString(c.Schema) || !sqlIdent.MatchString(c.Table) {
		return nil, errors.New("schema and table must be lower-case letters, digits and underscores, at most 48 characters")
	}
	// Keyword/value form: every value is quoted, so no field can add a
	// parameter of its own.
	q := func(v string) string { return "'" + strings.NewReplacer(`\`, `\\`, `'`, `\'`).Replace(v) + "'" }
	dsn := fmt.Sprintf("host=%s port=%d dbname=%s user=%s password=%s sslmode=%s application_name=hoplight connect_timeout=10",
		q(c.Host), c.Port, q(c.Database), q(c.User), q(c.Password), q(c.SSLMode))
	cc, err := pgx.ParseConfig(dsn)
	if err != nil {
		return nil, fmt.Errorf("invalid connection settings: %w", ScrubSecret(err, c.Password))
	}
	d := p.Dialer()
	cc.DialFunc = d.DialContext
	cc.Fallbacks = nil
	return &postgres{metricsCommon: c.metricsCommon, cfg: c, conn: cc, table: pgx.Identifier{c.Schema, c.Table}, policy: p}, nil
}

var hostnameRE = regexp.MustCompile(`^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$`)

func validHostname(h string) bool { return len(h) <= 253 && hostnameRE.MatchString(h) }

// ScrubSecret removes a password from an error message.
func ScrubSecret(err error, secret string) error {
	if err == nil || secret == "" {
		return err
	}
	return errors.New(strings.ReplaceAll(err.Error(), secret, Redacted))
}

func (s *postgres) host() string { return s.cfg.Host }

func (s *postgres) close() {
	if s.db != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = s.db.Close(ctx)
		s.db = nil
	}
}

// connect opens the connection and creates the table once.
func (s *postgres) connect(ctx context.Context) error {
	if s.db != nil && !s.db.IsClosed() {
		return nil
	}
	s.ready = false
	db, err := pgx.ConnectConfig(ctx, s.conn)
	if err != nil {
		return fmt.Errorf("connect: %w", ScrubSecret(err, s.cfg.Password))
	}
	s.db = db
	if err := s.ensureTable(ctx); err != nil {
		s.close()
		return err
	}
	s.ready = true
	return nil
}

func (s *postgres) ensureTable(ctx context.Context) error {
	t := s.table.Sanitize()
	idx := pgx.Identifier{s.cfg.Table + "_lookup"}.Sanitize()
	stmts := []string{
		`CREATE TABLE IF NOT EXISTS ` + t + ` (
			time timestamptz NOT NULL,
			measurement text NOT NULL,
			field text NOT NULL,
			value double precision NOT NULL,
			tags jsonb NOT NULL DEFAULT '{}'
		)`,
		`CREATE INDEX IF NOT EXISTS ` + idx + ` ON ` + t + ` (measurement, field, time DESC)`,
	}
	for _, q := range stmts {
		if _, err := s.db.Exec(ctx, q); err != nil {
			return fmt.Errorf("create table %s: %w", t, err)
		}
	}
	if s.cfg.Timescale {
		var ok bool
		if err := s.db.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'timescaledb')`).Scan(&ok); err != nil {
			return err
		}
		if !ok {
			return errors.New("timescale is set but the timescaledb extension is not installed in this database")
		}
		if _, err := s.db.Exec(ctx, `SELECT create_hypertable($1::regclass, 'time', if_not_exists => TRUE, migrate_data => TRUE)`, t); err != nil {
			return fmt.Errorf("create hypertable: %w", err)
		}
	}
	return nil
}

func (s *postgres) writePoints(ctx context.Context, pts []tsdb.Point) error {
	if err := s.connect(ctx); err != nil {
		return err
	}
	rows := make([][]any, 0, len(pts)*4)
	for _, p := range pts {
		tags := map[string]string{}
		for k, v := range p.Tags {
			if v != "" {
				tags[k] = v
			}
		}
		for k, v := range p.Strings { // the value column is numeric: text rides in tags
			tags[k] = v
		}
		for f, v := range p.Fields {
			if v != v || v > 1e308 || v < -1e308 { // NaN and infinities
				continue
			}
			rows = append(rows, []any{p.Time, p.Measurement, f, v, tags})
		}
	}
	if len(rows) == 0 {
		return nil
	}
	_, err := s.db.CopyFrom(ctx, s.table, []string{"time", "measurement", "field", "value", "tags"}, pgx.CopyFromRows(rows))
	if err != nil {
		s.close() // reconnect on the next batch
		return fmt.Errorf("write: %w", err)
	}
	return nil
}

func (s *postgres) test(ctx context.Context) error {
	return s.connect(ctx)
}

// portString is used by destination() so that a changed port also asks for
// the password again.
func portString(v any) string {
	switch p := v.(type) {
	case float64:
		return strconv.Itoa(int(p))
	case string:
		return p
	}
	return ""
}
