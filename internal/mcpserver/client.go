// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package mcpserver

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// maxResponse bounds how much of an API response is read.
const maxResponse = 8 << 20

// apiClient calls HopLight's REST API with a bearer token.
type apiClient struct {
	base  string // ends in /api/v1
	token string
	http  *http.Client
}

func newAPIClient(rawURL, token string, hc *http.Client) (*apiClient, error) {
	if token == "" {
		return nil, errors.New("an API token is required")
	}
	u, err := url.Parse(strings.TrimSpace(rawURL))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return nil, fmt.Errorf("HopLight URL must be http(s)://host[:port], got %q", rawURL)
	}
	if hc == nil {
		// Mesh operations wait up to 90 s on the server.
		hc = &http.Client{Timeout: 120 * time.Second}
	}
	path := strings.TrimSuffix(strings.TrimSuffix(u.Path, "/"), "/api/v1")
	return &apiClient{base: u.Scheme + "://" + u.Host + path + "/api/v1", token: token, http: hc}, nil
}

// apiError is a non-2xx response.
type apiError struct {
	Status int
	Msg    string
	Code   string
}

func (e *apiError) Error() string {
	status := fmt.Sprintf("%d %s", e.Status, http.StatusText(e.Status))
	if e.Code != "" {
		status += ", code " + e.Code
	}
	switch e.Status {
	case http.StatusForbidden:
		return fmt.Sprintf("HopLight refused the request (%s): %s. The API token lacks the scope this tool needs; see docs/mcp.md", status, e.Msg)
	case http.StatusUnauthorized:
		return fmt.Sprintf("HopLight rejected the API token (%s): %s", status, e.Msg)
	}
	return fmt.Sprintf("HopLight API error (%s): %s", status, e.Msg)
}

// refused reports whether HopLight turned the request down before acting
// on it (a 4xx, or 503 for a disconnected radio), so nothing was transmitted.
func refused(err error) bool {
	var ae *apiError
	return errors.As(err, &ae) && (ae.Status >= 400 && ae.Status < 500 || ae.Status == http.StatusServiceUnavailable)
}

func (c *apiClient) get(ctx context.Context, path string, q url.Values, out any) error {
	u := c.base + path
	if len(q) > 0 {
		u += "?" + q.Encode()
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return err
	}
	return c.do(req, out)
}

func (c *apiClient) post(ctx context.Context, path string, body, out any) error {
	b, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.base+path, bytes.NewReader(b))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	return c.do(req, out)
}

func (c *apiClient) do(req *http.Request, out any) error {
	req.Header.Set("Authorization", "Bearer "+c.token)
	req.Header.Set("Accept", "application/json")
	resp, err := c.http.Do(req)
	if err != nil {
		// The URL carries no secret; the token is only in a header.
		return fmt.Errorf("HopLight unreachable: %w", err)
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxResponse))
	if err != nil {
		return fmt.Errorf("reading HopLight response: %w", err)
	}
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		return errorFrom(resp.StatusCode, body)
	}
	return decodeRedacted(body, out)
}

func errorFrom(status int, body []byte) error {
	var e struct {
		Error string `json:"error"`
		Code  string `json:"code"`
	}
	if json.Unmarshal(body, &e) != nil || e.Error == "" {
		e.Error = http.StatusText(status)
	}
	return &apiError{Status: status, Msg: e.Error, Code: e.Code}
}

// decodeRedacted strips secret fields from a JSON body, then decodes it
// into out. Every response passes through here.
func decodeRedacted(body []byte, out any) error {
	if out == nil || len(bytes.TrimSpace(body)) == 0 {
		return nil
	}
	dec := json.NewDecoder(bytes.NewReader(body))
	dec.UseNumber()
	var v any
	if err := dec.Decode(&v); err != nil {
		return fmt.Errorf("HopLight returned invalid JSON: %w", err)
	}
	clean, err := json.Marshal(redact(v))
	if err != nil {
		return err
	}
	return json.Unmarshal(clean, out)
}
