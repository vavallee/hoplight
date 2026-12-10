// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base32"
	"encoding/hex"
	"strings"
)

// TokenPrefix marks HopLight API tokens so secret scanners can find leaked
// ones.
const TokenPrefix = "hl_"

var b32 = base32.StdEncoding.WithPadding(base32.NoPadding)

// randomString returns n random bytes, base32-encoded lowercase.
func randomString(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return strings.ToLower(b32.EncodeToString(b))
}

// NewAPIToken returns a new token, its display prefix and its storage hash.
func NewAPIToken() (token, prefix, hash string) {
	body := randomString(30)
	token = TokenPrefix + body
	return token, body[:8], HashSecret(token)
}

// HashSecret returns the hex sha256 of a high-entropy secret. Tokens and
// session IDs carry >=160 bits of entropy, so a fast hash is appropriate.
func HashSecret(s string) string {
	sum := sha256.Sum256([]byte(s))
	return hex.EncodeToString(sum[:])
}
