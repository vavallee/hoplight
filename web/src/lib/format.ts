// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { LPPValue } from '../api/types'

/** Human relative time, e.g. "3m ago", "in 5s", "2d ago". */
export function relativeTime(ms: number, now = Date.now()): string {
  if (!ms) return 'never'
  const diff = Math.round((now - ms) / 1000)
  const abs = Math.abs(diff)
  let s: string
  if (abs < 5) return 'just now'
  if (abs < 60) s = `${abs}s`
  else if (abs < 3600) s = `${Math.floor(abs / 60)}m`
  else if (abs < 86400) s = `${Math.floor(abs / 3600)}h`
  else if (abs < 86400 * 60) s = `${Math.floor(abs / 86400)}d`
  else if (abs < 86400 * 730) s = `${Math.floor(abs / (86400 * 30))}mo`
  else s = `${Math.floor(abs / (86400 * 365))}y`
  return diff >= 0 ? `${s} ago` : `in ${s}`
}

export function absoluteTime(ms: number): string {
  if (!ms) return '—'
  return new Date(ms).toLocaleString(undefined, { hour12: false })
}

export function clockTime(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, { hour12: false })
}

/** Seconds → "3d 4h", "5m 2s". */
export function duration(secs: number | null | undefined): string {
  if (secs === null || secs === undefined || Number.isNaN(secs)) return '—'
  const s = Math.max(0, Math.floor(secs))
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  const r = s % 60
  if (d) return `${d}d ${h}h`
  if (h) return `${h}h ${m}m`
  if (m) return `${m}m ${r}s`
  return `${r}s`
}

export function bytes(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—'
  const u = ['B', 'KB', 'MB', 'GB', 'TB']
  let v = n
  let i = 0
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024
    i++
  }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${u[i]}`
}

export function freqMHz(khz: number | undefined): string {
  if (!khz) return '—'
  return `${(khz / 1000).toFixed(3)} MHz`
}

export function bandwidthKHz(hz: number | undefined): string {
  if (!hz) return '—'
  const k = hz / 1000
  return `${Number.isInteger(k) ? k : k.toFixed(1)} kHz`
}

export function battery(mv: number | null | undefined): string {
  if (!mv) return '—'
  return `${(mv / 1000).toFixed(2)} V`
}

/** Rough Li-ion percentage from millivolts (3.0 V empty, 4.2 V full). */
export function batteryPercent(mv: number | null | undefined): number | null {
  if (!mv) return null
  return Math.max(0, Math.min(100, Math.round(((mv - 3000) / 1200) * 100)))
}

export function num(n: number | null | undefined, digits = 0): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '—'
  return n.toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: digits })
}

export function snrText(snr: number | null | undefined): string {
  if (snr === null || snr === undefined) return '—'
  return `${snr.toFixed(snr % 1 === 0 ? 0 : 2)} dB`
}

export function shortKey(key: string, n = 8): string {
  return key ? key.slice(0, n) : ''
}

export function coord(v: number | null | undefined): string {
  if (v === null || v === undefined) return '—'
  return v.toFixed(5)
}

/** Durations accepted by the backend's "since"/"seen_within" (Go syntax). */
export const TIME_WINDOWS: { value: string; label: string }[] = [
  { value: '1h', label: '1 hour' },
  { value: '6h', label: '6 hours' },
  { value: '24h', label: '24 hours' },
  { value: '72h', label: '3 days' },
  { value: '168h', label: '7 days' },
  { value: '720h', label: '30 days' },
]

export function windowToMs(w: string): number {
  const m = /^(\d+)([smhd])$/.exec(w)
  if (!m) return 0
  const n = Number(m[1])
  return n * ({ s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 } as const)[m[2] as 's' | 'm' | 'h' | 'd']
}

/** Which units distances and temperatures are shown in. The API always speaks km and °C. */
export type UnitSystem = 'metric' | 'imperial'

const KM_PER_MILE = 1.609344

export function distanceIn(km: number, units: UnitSystem): { value: number; unit: 'km' | 'mi' } {
  return units === 'imperial' ? { value: km / KM_PER_MILE, unit: 'mi' } : { value: km, unit: 'km' }
}

export function formatDistance(km: number, units: UnitSystem): string {
  const { value, unit } = distanceIn(km, units)
  return `${value.toFixed(1)} ${unit}`
}

export function temperatureIn(celsius: number, units: UnitSystem): { value: number; unit: '°C' | '°F' } {
  return units === 'imperial' ? { value: (celsius * 9) / 5 + 32, unit: '°F' } : { value: celsius, unit: '°C' }
}

/** A telemetry reading with a temperature shown in the chosen units; anything else is returned as is. */
export function lppInUnits(v: LPPValue, units: UnitSystem): LPPValue {
  if (units === 'metric' || v.unit !== '°C' || typeof v.value !== 'number') return v
  return { ...v, ...temperatureIn(v.value, units) }
}
