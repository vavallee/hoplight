// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package secretbox

import (
	"bytes"
	"encoding/base64"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func newBox(t *testing.T, fill byte) *Box {
	t.Helper()
	b, err := New(bytes.Repeat([]byte{fill}, 32))
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func TestNewRejectsWrongKeyLength(t *testing.T) {
	for _, n := range []int{0, 16, 31, 33, 64} {
		if _, err := New(make([]byte, n)); err == nil {
			t.Errorf("key of %d bytes accepted", n)
		}
	}
}

func TestSealOpenRoundTrip(t *testing.T) {
	b := newBox(t, 1)
	for _, in := range [][]byte{[]byte("hunter2"), {}, bytes.Repeat([]byte{0xff}, 4096)} {
		got, err := b.Open(b.Seal(in))
		if err != nil {
			t.Fatalf("open: %v", err)
		}
		if !bytes.Equal(got, in) {
			t.Errorf("round trip of %d bytes returned %d bytes", len(in), len(got))
		}
	}
}

func TestSealDoesNotContainPlaintext(t *testing.T) {
	b := newBox(t, 1)
	if bytes.Contains(b.Seal([]byte("correct-horse-battery")), []byte("correct-horse")) {
		t.Fatal("sealed value contains the plaintext")
	}
}

func TestSealUsesFreshNonce(t *testing.T) {
	b := newBox(t, 1)
	a, c := b.Seal([]byte("same")), b.Seal([]byte("same"))
	if bytes.Equal(a, c) {
		t.Fatal("two seals of the same plaintext are identical")
	}
	ns := b.aead.NonceSize()
	if bytes.Equal(a[1:1+ns], c[1:1+ns]) {
		t.Fatal("nonce was reused")
	}
}

func TestOpenRejectsTamperedValue(t *testing.T) {
	b := newBox(t, 1)
	sealed := b.Seal([]byte("secret"))
	for i := 1; i < len(sealed); i++ {
		bad := append([]byte(nil), sealed...)
		bad[i] ^= 0x01
		if _, err := b.Open(bad); err == nil {
			t.Fatalf("flipping byte %d was not detected", i)
		}
	}
}

func TestOpenRejectsMalformedValue(t *testing.T) {
	b := newBox(t, 1)
	sealed := b.Seal([]byte("secret"))
	wrongVersion := append([]byte{sealed[0] + 1}, sealed[1:]...)
	for name, in := range map[string][]byte{
		"nil":           nil,
		"empty":         {},
		"version only":  {version},
		"truncated":     sealed[:len(sealed)-1],
		"wrong version": wrongVersion,
	} {
		if _, err := b.Open(in); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
}

func TestOpenRejectsWrongKey(t *testing.T) {
	sealed := newBox(t, 1).Seal([]byte("secret"))
	if _, err := newBox(t, 2).Open(sealed); err == nil {
		t.Fatal("a different key opened the value")
	}
}

func TestSealForBindsPurpose(t *testing.T) {
	b := newBox(t, 1)
	sealed := b.SealFor("invite", []byte("payload"))
	got, err := b.OpenFor("invite", sealed)
	if err != nil || string(got) != "payload" {
		t.Fatalf("same purpose: %q, %v", got, err)
	}
	if _, err := b.OpenFor("export", sealed); err == nil {
		t.Error("value sealed for one purpose opened for another")
	}
	if _, err := b.Open(sealed); err == nil {
		t.Error("purpose-bound value opened as a stored value")
	}
	if _, err := b.OpenFor("invite", b.Seal([]byte("payload"))); err == nil {
		t.Error("stored value opened as a purpose-bound value")
	}
}

func TestLoadOrCreateUsesExplicitKey(t *testing.T) {
	key := bytes.Repeat([]byte{7}, 32)
	path := filepath.Join(t.TempDir(), "secret.key")
	b, err := LoadOrCreate(" "+base64.StdEncoding.EncodeToString(key)+"\n", path)
	if err != nil {
		t.Fatal(err)
	}
	want, _ := New(key)
	got, err := b.Open(want.Seal([]byte("x")))
	if err != nil || string(got) != "x" {
		t.Fatalf("explicit key not used: %v", err)
	}
	if _, err := os.Stat(path); !os.IsNotExist(err) {
		t.Error("key file written although an explicit key was given")
	}
}

func TestLoadOrCreateRejectsBadExplicitKey(t *testing.T) {
	path := filepath.Join(t.TempDir(), "secret.key")
	if _, err := LoadOrCreate("not base64!!", path); err == nil {
		t.Error("non-base64 key accepted")
	}
	short := base64.StdEncoding.EncodeToString(make([]byte, 16))
	if _, err := LoadOrCreate(short, path); err == nil {
		t.Error("16-byte key accepted")
	}
}

func TestLoadOrCreateGeneratesPrivateKeyFileOnce(t *testing.T) {
	path := filepath.Join(t.TempDir(), "nested", "secret.key")
	first, err := LoadOrCreate("", path)
	if err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if perm := info.Mode().Perm(); perm != 0o600 {
		t.Errorf("key file mode %o, want 600", perm)
	}
	second, err := LoadOrCreate("", path)
	if err != nil {
		t.Fatal(err)
	}
	got, err := second.Open(first.Seal([]byte("persist")))
	if err != nil || string(got) != "persist" {
		t.Fatalf("restart derived a different key: %v", err)
	}
}

func TestLoadOrCreateRejectsCorruptKeyFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "secret.key")
	if err := os.WriteFile(path, []byte("%%%"), 0o600); err != nil {
		t.Fatal(err)
	}
	_, err := LoadOrCreate("", path)
	if err == nil || !strings.Contains(err.Error(), "corrupt") {
		t.Fatalf("want corrupt-file error, got %v", err)
	}
	if b, _ := os.ReadFile(path); string(b) != "%%%" {
		t.Error("corrupt key file was overwritten")
	}
}
