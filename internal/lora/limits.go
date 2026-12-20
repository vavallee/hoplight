// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

// Package lora holds LoRa physical-layer constants shared by the API and the
// exporters.
package lora

// Limit is the lowest SNR at which the demodulator still decodes a packet at
// one spreading factor.
type Limit struct {
	SF         uint8   `json:"sf"`
	SNRLimitDB float64 `json:"snr_limit_db"`
}

// limits is the demodulator SNR limit per spreading factor, from the
// "LoRa" receiver sensitivity table of the Semtech SX1261/SX1262 datasheet
// (DS.SX1261-2): SF5 -2.5 dB, SF6 -5, SF7 -7.5, then 2.5 dB lower for each
// step to SF12 at -20 dB. A packet received below the limit is not decoded;
// the margin above it is how much SNR the link can lose before it fails.
var limits = [...]Limit{
	{5, -2.5}, {6, -5}, {7, -7.5}, {8, -10}, {9, -12.5}, {10, -15}, {11, -17.5}, {12, -20},
}

// Limits returns a copy of the table, SF5 first.
func Limits() []Limit { return append([]Limit(nil), limits[:]...) }

// DecodeLimitDB returns the SNR limit for sf; ok is false outside SF5-SF12.
func DecodeLimitDB(sf uint8) (float64, bool) {
	if sf < 5 || sf > 12 {
		return 0, false
	}
	return limits[sf-5].SNRLimitDB, true
}

// MarginDB is snr minus the decode limit for sf; ok is false for an
// unsupported sf.
func MarginDB(snr float64, sf uint8) (float64, bool) {
	l, ok := DecodeLimitDB(sf)
	return snr - l, ok
}
