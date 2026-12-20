// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { median } from '../repeater/perf/series'
import type { Win } from './compare'

const H = 3_600_000

export interface OverlayRow {
  /** Hours since the start of the window, at the middle of the bucket. */
  t: number
  a: number | null
  b: number | null
}

/** Bucket size that keeps a window of this length readable. */
export function overlayBucket(spanMs: number): number {
  return spanMs <= 14 * 24 * H ? H : 6 * H
}

function bucketed(samples: { ts: number; v: number }[], w: Win, bucket: number): Map<number, number> {
  const groups = new Map<number, number[]>()
  for (const s of samples) {
    if (s.ts < w.from || s.ts >= w.to) continue
    const k = Math.floor((s.ts - w.from) / bucket)
    const g = groups.get(k)
    if (g) g.push(s.v)
    else groups.set(k, [s.v])
  }
  const out = new Map<number, number>()
  for (const [k, xs] of groups) out.set(k, median(xs) as number)
  return out
}

/** Both windows on one axis of time since each window started: one row per bucket, median value each. */
export function overlayRows(a: { ts: number; v: number }[], wa: Win, b: { ts: number; v: number }[], wb: Win, bucket: number): OverlayRow[] {
  const ma = bucketed(a, wa, bucket)
  const mb = bucketed(b, wb, bucket)
  return [...new Set([...ma.keys(), ...mb.keys()])]
    .sort((x, y) => x - y)
    .map((k) => ({ t: ((k + 0.5) * bucket) / H, a: ma.get(k) ?? null, b: mb.get(k) ?? null }))
}

/** The band between two medians, lower edge first, and which window is higher. Null when either is missing. */
export function shadeBetween(medA: number | null, medB: number | null): { y1: number; y2: number; higher: 'A' | 'B' } | null {
  if (medA === null || medB === null) return null
  return { y1: Math.min(medA, medB), y2: Math.max(medA, medB), higher: medB >= medA ? 'B' : 'A' }
}
