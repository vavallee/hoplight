// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * Demodulator SNR limit per LoRa spreading factor, in dB: the lowest SNR at
 * which a packet is still decoded. From the LoRa receiver table of the Semtech
 * SX1261/SX1262 datasheet (DS.SX1261-2). Mirrors internal/lora/limits.go and
 * GET /api/v1/radio `decode_limits`; keep the two in step.
 */
export const DECODE_LIMITS: readonly { sf: number; snr_limit_db: number }[] = [
  { sf: 5, snr_limit_db: -2.5 },
  { sf: 6, snr_limit_db: -5 },
  { sf: 7, snr_limit_db: -7.5 },
  { sf: 8, snr_limit_db: -10 },
  { sf: 9, snr_limit_db: -12.5 },
  { sf: 10, snr_limit_db: -15 },
  { sf: 11, snr_limit_db: -17.5 },
  { sf: 12, snr_limit_db: -20 },
]

/** The SNR limit for a spreading factor, or null outside SF5 to SF12 or when unknown. */
export function decodeLimit(sf: number | null | undefined): number | null {
  if (sf === null || sf === undefined) return null
  return DECODE_LIMITS.find((l) => l.sf === sf)?.snr_limit_db ?? null
}

/** How many dB an SNR sits above the decode limit at `sf`; negative means it would not decode. Null when either is unknown. */
export function marginDb(snr: number | null | undefined, sf: number | null | undefined): number | null {
  if (snr === null || snr === undefined || Number.isNaN(snr)) return null
  const limit = decodeLimit(sf)
  return limit === null ? null : snr - limit
}
