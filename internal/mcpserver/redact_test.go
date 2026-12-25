// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package mcpserver

import (
	"encoding/json"
	"testing"
)

func TestRedactDropsSecretFields(t *testing.T) {
	in := `{"name":"n","password":"p","nested":{"admin_secret":"s","list":[{"token":"t","private_key":"k","prv_key":"k2","keep":1}]},"has_saved_password":true}`
	var v any
	if err := json.Unmarshal([]byte(in), &v); err != nil {
		t.Fatal(err)
	}
	b, _ := json.Marshal(redact(v))
	want := `{"name":"n","nested":{"list":[{"keep":1}]}}`
	if string(b) != want {
		t.Errorf("redact = %s, want %s", b, want)
	}
}
