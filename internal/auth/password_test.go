// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package auth

import (
	"strings"
	"testing"
)

func TestHashPasswordEnforcesMinimumLength(t *testing.T) {
	if _, err := HashPassword(strings.Repeat("a", MinPasswordLen-1)); err == nil {
		t.Fatal("short password accepted")
	}
	if _, err := HashPassword(strings.Repeat("a", MinPasswordLen)); err != nil {
		t.Fatalf("minimum length refused: %v", err)
	}
}

func TestPasswordRoundTrip(t *testing.T) {
	h, err := HashPassword("correct horse battery")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.HasPrefix(h, "$argon2id$") || strings.Contains(h, "correct horse") {
		t.Fatalf("unexpected encoding %q", h)
	}
	if !VerifyPassword(h, "correct horse battery") {
		t.Error("right password rejected")
	}
	for _, wrong := range []string{"", "correct horse batter", "Correct horse battery", "correct horse battery "} {
		if VerifyPassword(h, wrong) {
			t.Errorf("wrong password %q accepted", wrong)
		}
	}
}

func TestHashesAreSalted(t *testing.T) {
	a, _ := HashPassword("same password here")
	b, _ := HashPassword("same password here")
	if a == b {
		t.Fatal("two hashes of one password are identical")
	}
}

func TestVerifyPasswordRejectsUnusableHashes(t *testing.T) {
	good, _ := HashPassword("correct horse battery")
	parts := strings.Split(good, "$")
	badParams := append([]string(nil), parts...)
	badParams[3] = "m=x,t=y,p=z"
	badSalt := append([]string(nil), parts...)
	badSalt[4] = "!!!"
	badKey := append([]string(nil), parts...)
	badKey[5] = "!!!"
	bcrypt := "$2a$10$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ012"
	for name, h := range map[string]string{
		"empty":         "",
		"garbage":       "plaintext",
		"other scheme":  bcrypt,
		"bad params":    strings.Join(badParams, "$"),
		"bad salt":      strings.Join(badSalt, "$"),
		"bad key":       strings.Join(badKey, "$"),
		"plain as hash": "correct horse battery",
	} {
		if VerifyPassword(h, "correct horse battery") {
			t.Errorf("%s: accepted", name)
		}
	}
}
