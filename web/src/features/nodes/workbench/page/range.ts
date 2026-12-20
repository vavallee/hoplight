// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { RouteRange } from '../../../../api/remoteTypes'

const H = 3_600_000
const D = 24 * H

export const PRESETS = [
  { id: '6h', label: '6 h', ms: 6 * H },
  { id: '24h', label: '24 h', ms: D },
  { id: '7d', label: '7 d', ms: 7 * D },
  { id: '30d', label: '30 d', ms: 30 * D },
  { id: '90d', label: '90 d', ms: 90 * D },
] as const
export type PresetId = (typeof PRESETS)[number]['id']
export const DEFAULT_PRESET: PresetId = '7d'
/** A brush narrower than this is a click, not a range. */
export const MIN_RANGE_MS = 60_000

export const isPreset = (v: string | null | undefined): v is PresetId => PRESETS.some((p) => p.id === v)
const presetMs = (id: PresetId) => PRESETS.find((p) => p.id === id)!.ms

/** The URL's part of the range (see useWorkbenchState). */
export interface RangeState {
  range: PresetId
  from: number | null
  to: number | null
}

/** The range the whole page shows, resolved against the clock. */
export interface PageRange {
  from: number
  to: number
  /** A preset, or null for a custom range. */
  preset: PresetId | null
  custom: boolean
  /** The range ends at the present, so it moves with the clock. */
  live: boolean
}

/** The page range for a URL state and a time. A custom end in the future is clamped to now. */
export function resolveRange(s: RangeState, now: number): PageRange {
  if (s.from === null && s.to === null) return { from: now - presetMs(s.range), to: now, preset: s.range, custom: false, live: true }
  const to = s.to === null ? now : Math.min(s.to, now)
  const from = s.from ?? to - 7 * D
  return { from, to, preset: null, custom: true, live: s.to === null || s.to >= now }
}

export const isDefaultRange = (s: RangeState): boolean => s.range === DEFAULT_PRESET && s.from === null && s.to === null

/** Choosing a preset drops any custom range. */
export const presetPatch = (id: PresetId): RangeState => ({ range: id, from: null, to: null })

/** A brushed span on any chart becomes the page's custom range; null when it is too narrow to mean it. */
export function brushPatch(a: number, b: number): { from: number; to: number } | null {
  const from = Math.floor(Math.min(a, b))
  const to = Math.floor(Math.max(a, b))
  return to - from < MIN_RANGE_MS ? null : { from, to }
}

/** The query a server endpoint wants: a duration for a live preset (so a refresh moves with the clock), else from and to. */
export function rangeParams(r: PageRange): RouteRange {
  if (r.preset) return { since: `${Math.round(presetMs(r.preset) / H)}h` }
  return r.live ? { from: r.from } : { from: r.from, to: r.to }
}

/** Whole hours back from now to the start, for endpoints that take `since`. */
export const sinceHours = (r: PageRange, now: number): number => Math.max(1, Math.ceil((now - r.from) / H))

const dayFmt = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
const timeFmt = (t: number) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })

/** "last 7 days", or "Dec 12 to Dec 14". */
export function rangeLabel(r: PageRange): string {
  if (r.preset) {
    const p = PRESETS.find((x) => x.id === r.preset)!
    return `last ${p.ms < D ? `${p.ms / H} hours` : `${p.ms / D} days`}`
  }
  return r.to - r.from < 2 * D ? `${timeFmt(r.from)} to ${timeFmt(r.to)}` : `${dayFmt(r.from)} to ${dayFmt(r.to)}`
}

/** Hour-of-day maps need several days to show a pattern. */
export const MIN_HEAT_DAYS = 3

/** The span the hour-of-day maps cover: the page range, or MIN_HEAT_DAYS back from its end when that is shorter (`widened`). */
export function heatRange(r: PageRange): { from: number; to: number; widened: boolean } {
  if (r.to - r.from >= MIN_HEAT_DAYS * D) return { from: r.from, to: r.to, widened: false }
  return { from: r.to - MIN_HEAT_DAYS * D, to: r.to, widened: true }
}
