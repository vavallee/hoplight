// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

export type SignalLevel = 'good' | 'fair' | 'poor' | 'unknown'

/** SNR (dB) scale used everywhere: >= 5 good, -5..5 fair, < -5 poor. */
export function snrLevel(snr: number | null | undefined): SignalLevel {
  if (snr === null || snr === undefined || Number.isNaN(snr)) return 'unknown'
  if (snr >= 5) return 'good'
  if (snr >= -5) return 'fair'
  return 'poor'
}

/** RSSI (dBm) scale for LoRa: >= -90 good, -110..-90 fair, below poor. */
export function rssiLevel(rssi: number | null | undefined): SignalLevel {
  if (rssi === null || rssi === undefined || Number.isNaN(rssi)) return 'unknown'
  if (rssi >= -90) return 'good'
  if (rssi >= -110) return 'fair'
  return 'poor'
}

export const LEVEL_TEXT: Record<SignalLevel, string> = {
  good: 'text-emerald-400',
  fair: 'text-amber-400',
  poor: 'text-red-400',
  unknown: 'text-zinc-500',
}

export const LEVEL_PILL: Record<SignalLevel, string> = {
  good: 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/30',
  fair: 'bg-amber-500/10 text-amber-300 ring-amber-500/30',
  poor: 'bg-red-500/10 text-red-300 ring-red-500/30',
  unknown: 'bg-zinc-800 text-zinc-400 ring-zinc-700',
}

/** Hex colours for charts, maps and graphs (canvas can't use classes). */
export const LEVEL_COLOR: Record<SignalLevel, string> = {
  good: '#34d399', // emerald-400
  fair: '#fbbf24', // amber-400
  poor: '#f87171', // red-400
  unknown: '#71717a', // zinc-500
}

export function snrColor(snr: number | null | undefined): string {
  return LEVEL_COLOR[snrLevel(snr)]
}

/** Margin over the decode limit, in dB, where a link stops being "thin" and counts as solid. */
export const MARGIN_SOLID_DB = 10
/** Margin where a link stops being "marginal" and counts as thin. */
export const MARGIN_THIN_DB = 3

export type MarginBand = 'solid' | 'thin' | 'marginal' | 'below' | 'none'

/** Words shown next to every band: colour is never the only carrier. */
export const MARGIN_WORD: Record<MarginBand, string> = { solid: 'solid', thin: 'thin', marginal: 'marginal', below: 'below limit', none: 'no reading' }

/** Band of a margin (dB over the decode limit). A missing margin is "none", never zero. */
export function marginBand(margin: number | null | undefined): MarginBand {
  if (margin === null || margin === undefined || Number.isNaN(margin)) return 'none'
  if (margin >= MARGIN_SOLID_DB) return 'solid'
  if (margin >= MARGIN_THIN_DB) return 'thin'
  if (margin >= 0) return 'marginal'
  return 'below'
}

const BAND_LEVEL: Record<MarginBand, SignalLevel> = { solid: 'good', thin: 'fair', marginal: 'poor', below: 'poor', none: 'unknown' }

/** The signal level of a band. */
export const bandLevel = (band: MarginBand): SignalLevel => BAND_LEVEL[band]

/** The signal level (and so the existing colour tables) for a margin. */
export function marginLevel(margin: number | null | undefined): SignalLevel {
  return BAND_LEVEL[marginBand(margin)]
}
