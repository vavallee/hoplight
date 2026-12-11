// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

// Package secretbox encrypts small secrets (channel keys, repeater passwords,
// integration credentials) before they are written to the database, so a
// copied database file does not leak them on its own.
//
// The 32-byte key comes from HOPLIGHT_SECRET_KEY (base64) or is generated on
// first start and stored at <data>/secret.key with mode 0600.
package secretbox

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

const version byte = 1

// Box seals and opens values with AES-256-GCM.
type Box struct{ aead cipher.AEAD }

// New builds a Box from a 32-byte key.
func New(key []byte) (*Box, error) {
	if len(key) != 32 {
		return nil, fmt.Errorf("secretbox: key must be 32 bytes, got %d", len(key))
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	aead, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	return &Box{aead: aead}, nil
}

// LoadOrCreate resolves the key from the explicit base64 value, or from
// keyPath, generating keyPath if it does not exist.
func LoadOrCreate(explicitB64, keyPath string) (*Box, error) {
	if explicitB64 != "" {
		k, err := base64.StdEncoding.DecodeString(strings.TrimSpace(explicitB64))
		if err != nil {
			return nil, fmt.Errorf("secretbox: HOPLIGHT_SECRET_KEY is not base64: %w", err)
		}
		return New(k)
	}
	b, err := os.ReadFile(keyPath) //nolint:gosec // path under data dir
	if err == nil {
		k, err := base64.StdEncoding.DecodeString(strings.TrimSpace(string(b)))
		if err != nil {
			return nil, fmt.Errorf("secretbox: %s is corrupt: %w", keyPath, err)
		}
		return New(k)
	}
	if !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	k := make([]byte, 32)
	if _, err := rand.Read(k); err != nil {
		return nil, err
	}
	if err := os.MkdirAll(filepath.Dir(keyPath), 0o700); err != nil {
		return nil, err
	}
	f, err := os.OpenFile(keyPath, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600) //nolint:gosec
	if err != nil {
		return nil, err
	}
	if _, err := f.WriteString(base64.StdEncoding.EncodeToString(k) + "\n"); err != nil {
		_ = f.Close()
		return nil, err
	}
	if err := f.Close(); err != nil {
		return nil, err
	}
	return New(k)
}

// SealFor and OpenFor bind a value to a purpose, for sealed values that leave
// the server: one cannot be passed off as a value sealed for something else.
// Stored values use Seal and Open, whose format older releases can still read.
func (b *Box) SealFor(purpose string, plaintext []byte) []byte {
	return b.seal(plaintext, append([]byte{version}, purpose...))
}

// OpenFor decrypts a value produced by SealFor with the same purpose.
func (b *Box) OpenFor(purpose string, sealed []byte) ([]byte, error) {
	return b.open(sealed, append([]byte{version}, purpose...))
}

// Seal encrypts plaintext. Output: version || nonce || ciphertext+tag.
func (b *Box) Seal(plaintext []byte) []byte { return b.seal(plaintext, []byte{version}) }

func (b *Box) seal(plaintext, aad []byte) []byte {
	nonce := make([]byte, b.aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		panic(err) // crypto/rand failing is unrecoverable
	}
	out := make([]byte, 0, 1+len(nonce)+len(plaintext)+b.aead.Overhead())
	out = append(out, version)
	out = append(out, nonce...)
	return b.aead.Seal(out, nonce, plaintext, aad)
}

// Open decrypts a value produced by Seal.
func (b *Box) Open(sealed []byte) ([]byte, error) { return b.open(sealed, []byte{version}) }

func (b *Box) open(sealed, aad []byte) ([]byte, error) {
	ns := b.aead.NonceSize()
	if len(sealed) < 1+ns+b.aead.Overhead() || sealed[0] != version {
		return nil, errors.New("secretbox: malformed value")
	}
	return b.aead.Open(nil, sealed[1:1+ns], sealed[1+ns:], aad)
}
