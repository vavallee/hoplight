// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { LinkSample, Neighbor, TraceRecord } from '../../../../api/types'
import { decodeLimit } from '../../../../lib/loraLimits'
import { marginBand, type MarginBand } from '../../../../lib/signal'

/** The half-width of the gauge, in dB: both halves share this scale. */
export const GAUGE_SCALE_DB = 20
/** A negative margin is drawn as a stub at most this share of a half, so it never reaches the other side's bar. */
const STUB_SHARE = 0.25
/** The shortest bar drawn for a margin of 0 or just above, so "marginal" is visible. */
const MIN_BAR = 4

export type GaugeBar = { kind: 'none' } | { kind: 'positive' | 'negative'; len: number; clipped: boolean }

/** Geometry of one side of the margin gauge: a bar of `half` units for GAUGE_SCALE_DB. A missing margin is `none`, never zero. */
export function gaugeBar(margin: number | null | undefined, half: number): GaugeBar {
  if (margin === null || margin === undefined || Number.isNaN(margin)) return { kind: 'none' }
  const frac = Math.abs(margin) / GAUGE_SCALE_DB
  if (margin < 0) {
    const cap = half * STUB_SHARE
    const len = Math.min(Math.max(frac * half, MIN_BAR), cap)
    return { kind: 'negative', len, clipped: frac * half > cap }
  }
  return { kind: 'positive', len: Math.min(Math.max(frac * half, MIN_BAR), half), clipped: frac > 1 }
}

export interface BoxStats {
  n: number
  min: number
  max: number
  q1: number
  median: number
  q3: number
  /** 5th and 95th percentile: the whiskers. */
  p5: number
  p95: number
  /** Fewer than five values: draw the values, not a box. */
  points: boolean
  /** The values, ascending. */
  values: number[]
}

function quantile(sorted: number[], q: number): number {
  const i = q * (sorted.length - 1)
  const lo = Math.floor(i)
  const hi = Math.ceil(i)
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (i - lo)
}

/** Quartiles and 5 to 95 % whiskers (linear interpolation) of a set of SNR or margin values; null for none. */
export function boxStats(xs: number[]): BoxStats | null {
  const v = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b)
  if (v.length === 0) return null
  return {
    n: v.length,
    min: v[0]!,
    max: v[v.length - 1]!,
    q1: quantile(v, 0.25),
    median: quantile(v, 0.5),
    q3: quantile(v, 0.75),
    p5: quantile(v, 0.05),
    p95: quantile(v, 0.95),
    points: v.length < 5,
    values: v,
  }
}

export type Dir = 'rx' | 'tx'
export type Source = 'neighbours' | 'trace'

/** One direction of a link: the newest reading in range and what it says. */
export interface Side {
  snr: number | null
  /** dB over the decode limit at the sample's spreading factor (else the radio's); null when unknown. */
  margin: number | null
  band: MarginBand
  source: Source | null
  /** Unix ms of the reading. */
  ts: number | null
  sf: number | null
}

export interface DirectRow {
  /** Full key when it resolves, else the hash. */
  key: string
  name: string
  /** The repeater hears the neighbour (neighbour table, or a trace's return leg). */
  rx: Side
  /** The neighbour hears the repeater (trace). */
  tx: Side
  /** Traces sent to this neighbour in range, and how many came back. */
  sent: number
  ok: number
  replyRate: number | null
  /** Unix ms of the newest reading; null when none in range. */
  newest: number | null
  /** The smaller of the two margins; null when neither is known. */
  weakest: number | null
  stale: boolean
  neverHeard: boolean
  /** One side is at least a band and 6 dB worse than the other. */
  oneSided: boolean
  /** The decode limit in force for the newest reading, dB SNR; null when unknown. */
  limitDb: number | null
  /** Samples in range, newest last. */
  samples: LinkSample[]
}

export interface BuildInput {
  samples: LinkSample[]
  stored: Neighbor[]
  /** Hash or key to the full key where it is known, else the input. */
  resolveKey: (peer: string) => string
  nameOf: (key: string) => string
  radioSf: number | null
  from: number
  to: number
  now: number
  /** A reading older than this makes a row stale. */
  staleMs: number
}

const noSide = (): Side => ({ snr: null, margin: null, band: 'none', source: null, ts: null, sf: null })

/** Margin of one SNR reading: SNR minus the decode limit at the sample's spreading factor, else the radio's. */
export function sampleMargin(snr: number | undefined | null, sf: number | null, radioSf: number | null): number | null {
  if (snr === undefined || snr === null) return null
  const limit = decodeLimit(sf ?? radioSf)
  return limit === null ? null : snr - limit
}

function side(samples: LinkSample[], dir: Dir, radioSf: number | null): Side {
  let best: LinkSample | null = null
  for (const s of samples) {
    const v = dir === 'rx' ? s.rx_snr : s.tx_snr
    if (v === undefined || v === null) continue
    if (!best || s.ts > best.ts) best = s
  }
  if (!best) return noSide()
  const snr = (dir === 'rx' ? best.rx_snr : best.tx_snr) ?? null
  const margin = sampleMargin(snr, best.sf, radioSf)
  return { snr, margin, band: marginBand(margin), source: best.source, ts: best.ts, sf: best.sf ?? radioSf }
}

const BAND_RANK: Record<MarginBand, number> = { none: -1, below: 0, marginal: 1, thin: 2, solid: 3 }
const ONE_SIDED_DB = 6

/**
 * One row per zero-hop neighbour of the repeater: link samples of route
 * `direct` plus the stored neighbour table, merged by neighbour. Each side keeps
 * its own newest reading and says where it came from.
 */
export function buildDirectRows(inp: BuildInput): DirectRow[] {
  const byKey = new Map<string, LinkSample[]>()
  const add = (k: string, s: LinkSample) => {
    const l = byKey.get(k)
    if (l) l.push(s)
    else byKey.set(k, [s])
  }
  for (const s of inp.samples) {
    if (s.route !== 'direct' || !s.peer) continue
    add(inp.resolveKey(s.peer).toLowerCase(), s)
  }
  const known = new Set<string>()
  for (const n of inp.stored) {
    const key = inp.resolveKey(n.neighbor).toLowerCase()
    known.add(key)
    if (n.ts < inp.from || n.ts > inp.to || n.snr === null) continue
    const list = byKey.get(key) ?? []
    if (list.some((s) => s.source === 'neighbours' && s.ts === n.ts)) continue
    add(key, { ts: n.ts, peer: key, source: 'neighbours', ok: true, rx_snr: n.snr, route: 'direct', via: [], from: key, to: '', sf: n.sf })
  }
  for (const k of known) if (!byKey.has(k)) byKey.set(k, [])

  const rows: DirectRow[] = []
  for (const [key, all] of byKey) {
    const samples = all.filter((s) => s.ts >= inp.from && s.ts <= inp.to).sort((a, b) => a.ts - b.ts)
    const rx = side(samples, 'rx', inp.radioSf)
    const tx = side(samples, 'tx', inp.radioSf)
    const traces = samples.filter((s) => s.source === 'trace')
    const ok = traces.filter((s) => s.ok).length
    const newest = Math.max(rx.ts ?? -Infinity, tx.ts ?? -Infinity)
    const margins = [rx.margin, tx.margin].filter((m): m is number => m !== null)
    const ranks = [rx, tx].filter((x) => x.margin !== null)
    const newestSide = (rx.ts ?? 0) >= (tx.ts ?? 0) ? rx : tx
    const limit = newestSide.ts === null ? null : decodeLimit(newestSide.sf)
    rows.push({
      key,
      name: inp.nameOf(key),
      rx,
      tx,
      sent: traces.length,
      ok,
      replyRate: traces.length ? ok / traces.length : null,
      newest: Number.isFinite(newest) ? newest : null,
      weakest: margins.length ? Math.min(...margins) : null,
      stale: Number.isFinite(newest) && inp.now - newest > inp.staleMs,
      neverHeard: !Number.isFinite(newest),
      oneSided: ranks.length === 2 && Math.abs(rx.margin! - tx.margin!) >= ONE_SIDED_DB && Math.abs(BAND_RANK[rx.band] - BAND_RANK[tx.band]) >= 1,
      limitDb: limit,
      samples,
    })
  }
  return rows
}

export type SortKey = 'weakest' | 'name' | 'age' | 'replies'

export const SORT_LABEL: Record<SortKey, string> = { weakest: 'Weakest margin', name: 'Name', age: 'Newest reading', replies: 'Reply rate' }

/** Rows with nothing to compare (no margin, no reading, no traces) sort last. A new array. */
export function sortRows(rows: DirectRow[], by: SortKey): DirectRow[] {
  const nullsLast = (a: number | null, b: number | null, sign = 1) => (a === null && b === null ? 0 : a === null ? 1 : b === null ? -1 : sign * (a - b))
  const out = [...rows]
  const tie = (a: DirectRow, b: DirectRow) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key)
  switch (by) {
    case 'name':
      return out.sort(tie)
    case 'age':
      return out.sort((a, b) => nullsLast(a.newest, b.newest, -1) || tie(a, b))
    case 'replies':
      return out.sort((a, b) => nullsLast(a.replyRate, b.replyRate) || tie(a, b))
    default:
      return out.sort((a, b) => nullsLast(a.weakest, b.weakest) || tie(a, b))
  }
}

export interface SparkPoint {
  ts: number
  /** Median over the bucket of the weaker direction's margin, dB. */
  v: number
}

/** Median margin (weaker direction of each sample) per time bucket over [from, to]; buckets without a reading are left out. */
export function sparkSeries(samples: LinkSample[], from: number, to: number, buckets: number, radioSf: number | null): SparkPoint[] {
  const w = (to - from) / buckets
  const groups = new Map<number, number[]>()
  for (const s of samples) {
    if (s.ts < from || s.ts > to) continue
    const ms = [sampleMargin(s.rx_snr, s.sf, radioSf), sampleMargin(s.tx_snr, s.sf, radioSf)].filter((m): m is number => m !== null)
    if (!ms.length) continue
    const i = Math.min(buckets - 1, Math.floor((s.ts - from) / w))
    const g = groups.get(i)
    if (g) g.push(Math.min(...ms))
    else groups.set(i, [Math.min(...ms)])
  }
  return [...groups.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([i, v]) => {
      const sorted = [...v].sort((a, b) => a - b)
      const m = sorted.length >> 1
      return { ts: from + (i + 0.5) * w, v: sorted.length % 2 ? sorted[m]! : (sorted[m - 1]! + sorted[m]!) / 2 }
    })
}

/**
 * Stored traces aimed at one neighbour over a single hop, newest first. A trace
 * records its target; an older one without a target counts when its path is
 * R > X > R and X is the neighbour. Remote traces never count.
 */
export function tracesToPeer(traces: TraceRecord[], peerKey: string): TraceRecord[] {
  const k = peerKey.toLowerCase()
  const is = (h: string) => h !== '' && (k.startsWith(h.toLowerCase()) || h.toLowerCase().startsWith(k))
  return traces
    .filter((t) => {
      if (t.route === 'remote') return false
      if (t.target) return is(t.target)
      return t.path.length === 3 && t.path[0] === t.path[2] && is(t.path[1]!)
    })
    .sort((a, b) => b.ts - a.ts)
}

/** Margins of the link between my radio and the repeater when direct: the newest reading of each side from samples with no peer. */
export function selfMargins(samples: LinkSample[], radioSf: number | null): { rx: number | null; tx: number | null } {
  const mine = samples.filter((s) => s.peer === '' && s.route === 'direct')
  return { rx: side(mine, 'rx', radioSf).margin, tx: side(mine, 'tx', radioSf).margin }
}
