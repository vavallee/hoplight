// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/vavallee/hoplight/internal/meshcore/protocol"
)

func TestRadioErrorUnexpectedReply(t *testing.T) {
	_, parseErr := protocol.ParseSent([]byte{protocol.RespNoMoreMessages})
	_, shortErr := protocol.ParseSent([]byte{protocol.RespSent, 1, 0})
	for name, err := range map[string]error{
		"other reply": fmt.Errorf("login: %w", parseErr),
		"short SENT":  fmt.Errorf("login: %w", shortErr),
	} {
		rec := httptest.NewRecorder()
		(&Server{}).radioError(rec, err)
		var body apiError
		if e := json.Unmarshal(rec.Body.Bytes(), &body); e != nil {
			t.Fatal(e)
		}
		if rec.Code != http.StatusBadGateway || body.Code != "unexpected_reply" || !strings.Contains(body.Error, "0x") {
			t.Errorf("%s: %d %+v", name, rec.Code, body)
		}
	}
}
