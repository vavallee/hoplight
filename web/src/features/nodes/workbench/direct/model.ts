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

export const SORT_KEYS = ['margin', 'rx', 'tx', 'age', 'replies', 'traces', 'name'] as const
export type SortKey = (typeof SORT_KEYS)[number]
export type SortDir = 'asc' | 'desc'
export interface SortSpec {
  key: SortKey
  dir: SortDir
}

/** The key's name in the sort dropdown. `self` is the page's own repeater, named so a side reads without guessing. */
export function sortKeyLabel(key: SortKey, self: string): string {
  switch (key) {
    case 'margin':
      return 'Margin (weaker side)'
    case 'rx':
      return `${self} hears the neighbour`
    case 'tx':
      return `Neighbour hears ${self}`
    case 'age':
      return 'Last heard'
    case 'replies':
      return 'Reply rate'
    case 'traces':
      return 'Traces sent'
    case 'name':
      return 'Name'
  }
}

/** The direction each key starts in: the one that surfaces the problem first, or the newest. */
export const NATURAL_DIR: Record<SortKey, SortDir> = { margin: 'asc', rx: 'asc', tx: 'asc', age: 'desc', replies: 'asc', traces: 'desc', name: 'asc' }

export const DEFAULT_SORT: SortSpec = { key: 'margin', dir: 'asc' }

const DIR_WORDS: Record<SortKey, [asc: string, desc: string]> = {
  margin: ['Weakest first', 'Strongest first'],
  rx: ['Weakest first', 'Strongest first'],
  tx: ['Weakest first', 'Strongest first'],
  age: ['Oldest first', 'Newest first'],
  replies: ['Lowest first', 'Highest first'],
  traces: ['Fewest first', 'Most first'],
  name: ['A to Z', 'Z to A'],
}

/** What a direction means for a key, in words. */
export const sortDirLabel = (key: SortKey, dir: SortDir): string => DIR_WORDS[key][dir === 'asc' ? 0 : 1]

const isKey = (v: string | null | undefined): v is SortKey => (SORT_KEYS as readonly string[]).includes(v ?? '')
const isDir = (v: string | null | undefined): v is SortDir => v === 'asc' || v === 'desc'

/**
 * The sort from the URL's `sort` and `dir`, else the remembered "key:dir", else
 * the default. A key without a direction takes the key's natural one.
 */
export function parseSort(key: string | null, dir: string | null, stored: string | null): SortSpec {
  if (isKey(key)) return { key, dir: isDir(dir) ? dir : NATURAL_DIR[key] }
  const [sk, sd] = (stored ?? '').split(':')
  if (isKey(sk)) return { key: sk, dir: isDir(sd) ? sd : NATURAL_DIR[sk] }
  return DEFAULT_SORT
}

const sortValue = (r: DirectRow, key: SortKey): number | string | null => {
  switch (key) {
    case 'margin':
      return r.weakest
    case 'rx':
      return r.rx.margin
    case 'tx':
      return r.tx.margin
    case 'age':
      return r.newest
    case 'replies':
      return r.replyRate
    case 'traces':
      return r.sent
    case 'name':
      return r.name
  }
}

/** Rows with no value for the key come last in either direction; ties break by name, then key. A new array. */
export function sortRows(rows: DirectRow[], by: SortSpec): DirectRow[] {
  const sign = by.dir === 'asc' ? 1 : -1
  const tie = (a: DirectRow, b: DirectRow) => a.name.localeCompare(b.name) || a.key.localeCompare(b.key)
  return [...rows].sort((a, b) => {
    const x = sortValue(a, by.key)
    const y = sortValue(b, by.key)
    if (x === null && y === null) return tie(a, b)
    if (x === null) return 1
    if (y === null) return -1
    const c = typeof x === 'string' ? x.localeCompare(y as string) : x - (y as number)
    return sign * c || tie(a, b)
  })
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
