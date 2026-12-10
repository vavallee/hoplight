// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

package packet

import (
	"crypto/aes"
	"crypto/ed25519"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/sha512"
	"encoding/binary"
	"errors"

	"filippo.io/edwards25519"
	"golang.org/x/crypto/curve25519"
)

// PrivateKey is the firmware's 64-byte "expanded" Ed25519 private key:
// clamped scalar (32) ‖ nonce prefix (32). It is not a Go ed25519 seed.
type PrivateKey [64]byte

// ExpandSeed converts a 32-byte Ed25519 seed to the firmware key form.
func ExpandSeed(seed []byte) PrivateKey {
	h := sha512.Sum512(seed)
	h[0] &= 248
	h[31] &= 63
	h[31] |= 64
	return PrivateKey(h)
}

// PublicKey derives the Ed25519 public key.
func (k PrivateKey) PublicKey() ([32]byte, error) {
	s, err := edwards25519.NewScalar().SetBytesWithClamping(k[:32])
	if err != nil {
		return [32]byte{}, err
	}
	var out [32]byte
	copy(out[:], new(edwards25519.Point).ScalarBaseMult(s).Bytes())
	return out, nil
}

// SharedSecret computes the 32-byte ECDH secret between our key and a peer's
// Ed25519 public key (converted to its Montgomery form).
func SharedSecret(prv PrivateKey, peer [32]byte) ([32]byte, error) {
	p, err := new(edwards25519.Point).SetBytes(peer[:])
	if err != nil {
		return [32]byte{}, err
	}
	out, err := curve25519.X25519(prv[:32], p.BytesMontgomery())
	if err != nil {
		return [32]byte{}, err
	}
	var s [32]byte
	copy(s[:], out)
	return s, nil
}

// ErrMAC is returned when the 2-byte MAC does not verify.
var ErrMAC = errors.New("MAC mismatch")

// MACThenDecrypt verifies mac = HMAC-SHA256(key32, ct)[0:2] and decrypts ct
// with AES-128-ECB using key32[0:16]. The plaintext keeps its zero padding.
// For channel PSKs pass the 16-byte key; HMAC zero-pads keys, so this equals
// the firmware's psk‖0^16.
func MACThenDecrypt(key []byte, mac, ct []byte) ([]byte, error) {
	if len(ct) == 0 || len(ct)%aes.BlockSize != 0 || len(mac) != 2 || len(key) < 16 {
		return nil, errors.New("malformed ciphertext")
	}
	h := hmac.New(sha256.New, key)
	h.Write(ct)
	sum := h.Sum(nil)
	if !hmac.Equal(sum[:2], mac) {
		return nil, ErrMAC
	}
	block, err := aes.NewCipher(key[:16])
	if err != nil {
		return nil, err
	}
	pt := make([]byte, len(ct))
	for i := 0; i < len(ct); i += aes.BlockSize {
		block.Decrypt(pt[i:i+aes.BlockSize], ct[i:i+aes.BlockSize])
	}
	return pt, nil
}

// EncryptThenMAC is the inverse of MACThenDecrypt (used by tests and the
// simulator).
func EncryptThenMAC(key []byte, pt []byte) (mac, ct []byte) {
	n := (len(pt) + aes.BlockSize - 1) / aes.BlockSize * aes.BlockSize
	if n == 0 {
		n = aes.BlockSize
	}
	padded := make([]byte, n)
	copy(padded, pt)
	block, _ := aes.NewCipher(key[:16])
	ct = make([]byte, n)
	for i := 0; i < n; i += aes.BlockSize {
		block.Encrypt(ct[i:i+aes.BlockSize], padded[i:i+aes.BlockSize])
	}
	h := hmac.New(sha256.New, key)
	h.Write(ct)
	return h.Sum(nil)[:2], ct
}

// HashtagChannelKey derives a hashtag channel PSK: SHA256(name)[0:16], where
// name includes the leading '#'. Hashing is byte-exact (no case folding), as
// in the firmware and Remote Terminal.
func HashtagChannelKey(name string) [16]byte {
	if len(name) == 0 || name[0] != '#' {
		name = "#" + name
	}
	sum := sha256.Sum256([]byte(name))
	var k [16]byte
	copy(k[:], sum[:16])
	return k
}

// ChannelHash returns SHA256(psk)[0].
func ChannelHash(psk []byte) byte {
	sum := sha256.Sum256(psk)
	return sum[0]
}

// VerifyAdvert checks an ADVERT payload signature.
func VerifyAdvert(payload []byte) bool {
	if len(payload) < 100 {
		return false
	}
	app := payload[100:]
	if len(app) > 32 {
		app = app[:32]
	}
	msg := make([]byte, 0, 36+len(app))
	msg = append(msg, payload[0:36]...)
	msg = append(msg, app...)
	return ed25519.Verify(ed25519.PublicKey(payload[0:32]), msg, payload[36:100])
}

// AckCRC computes the expected ACK for a plain DM: SHA256(ts ‖ flags ‖ text ‖
// senderPub)[0:4] as a little-endian uint32 (the companion reports ACKs as
// native u32).
func AckCRC(ts uint32, flags byte, text []byte, senderPub [32]byte) uint32 {
	s := sha256.New()
	var b [5]byte
	binary.LittleEndian.PutUint32(b[:4], ts)
	b[4] = flags
	s.Write(b[:])
	s.Write(text)
	s.Write(senderPub[:])
	return binary.LittleEndian.Uint32(s.Sum(nil)[:4])
}

// RegionKey derives a region scope key from its name ("#name" or "name").
func RegionKey(name string) [16]byte { return HashtagChannelKey(name) }

// RegionCode computes the transport code a scoped flood would carry.
func RegionCode(key [16]byte, payloadType int, payload []byte) uint16 {
	h := hmac.New(sha256.New, key[:])
	h.Write([]byte{byte(payloadType)}) //nolint:gosec
	h.Write(payload)
	sum := h.Sum(nil)
	code := binary.LittleEndian.Uint16(sum[:2])
	switch code {
	case 0:
		code = 1
	case 0xFFFF:
		code = 0xFFFE
	}
	return code
}
