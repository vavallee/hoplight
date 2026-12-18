// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { LinkSample } from '../../../../api/types'
import type { Row } from '../historySeries'

/** How a series is combined inside one time bucket. Gauges (noise, battery,
 * SNR) use the median, so one odd reading does not move the bucket. Rates
 * (packets per hour, airtime) use the mean. */
export type Agg = 'median' | 'mean' | 'max'

export function median(xs: number[]): number | null {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

function combine(xs: number[], agg: Agg): number | null {
  if (!xs.length) return null
  if (agg === 'median') return median(xs)
  if (agg === 'max') return Math.max(...xs)
  return xs.reduce((a, b) => a + b, 0) / xs.length
}

/**
 * Groups rows into buckets of `bucketMs` (0 = no grouping) and combines each
 * key with its own aggregation. A bucket row sits at the bucket's middle.
 */
export function bucketRows(rows: Row[], bucketMs: number, aggs: Record<string, Agg>, defaultAgg: Agg = 'mean'): Row[] {
  if (!bucketMs || rows.length === 0) return rows
  const groups = new Map<number, Row[]>()
  for (const r of rows) {
    const b = Math.floor(r.ts / bucketMs)
    const g = groups.get(b)
    if (g) g.push(r)
    else groups.set(b, [r])
  }
  const out: Row[] = []
  for (const [b, g] of [...groups.entries()].sort((x, y) => x[0] - y[0])) {
    const row: Row = { ts: b * bucketMs + bucketMs / 2 }
    const keys = new Set<string>()
    for (const r of g) for (const k of Object.keys(r)) if (k !== 'ts') keys.add(k)
    for (const k of keys) {
      const xs = g.map((r) => r[k]).filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
      row[k] = combine(xs, aggs[k] ?? defaultAgg)
    }
    out.push(row)
  }
  return out
}

/** Times the repeater rebooted: its uptime went down between two replies.
 * The time is the boot time, worked out from the later reply's uptime. */
export function reboots(rows: Row[]): number[] {
  const out: number[] = []
  let prev: number | null = null
  for (const r of rows) {
    const u = r.uptime_h
    if (typeof u !== 'number') continue
    if (prev !== null && u < prev) out.push(r.ts - u * 3_600_000)
    prev = u
  }
  return out
}

/** Rows whose time falls in [from, to). */
export function between<T extends { ts: number }>(rows: T[], from: number, to: number): T[] {
  return rows.filter((r) => r.ts >= from && r.ts < to)
}

/** Median of one key over rows, ignoring missing values. */
export function medianOf(rows: Row[], key: string): number | null {
  return median(rows.map((r) => r[key]).filter((v): v is number => typeof v === 'number' && Number.isFinite(v)))
}

/** A neighbour of the repeater and how much link data there is for it. */
export interface Peer {
  peer: string
  samples: number
}

/**
 * The peers with the most link samples, most first, at most `max`. The
 * companion ("") is left out: it has its own chart. The order is computed
 * once per fetched range, so zooming never changes a peer's colour.
 */
export function topPeers(links: LinkSample[], max: number): Peer[] {
  const n = new Map<string, number>()
  for (const l of links) if (l.peer) n.set(l.peer, (n.get(l.peer) ?? 0) + 1)
  return [...n.entries()]
    .map(([peer, samples]) => ({ peer, samples }))
    .sort((a, b) => b.samples - a.samples || a.peer.localeCompare(b.peer))
    .slice(0, max)
}

/**
 * Link samples as chart rows, one column per peer: `rx:<peer>` (repeater
 * heard the peer), `tx:<peer>` (peer heard the repeater) and `ok:<peer>`
 * (1 for a trace reply, 0 for a trace that did not come back). The
 * companion's columns use the peer name "me".
 */
export function linkRows(links: LinkSample[]): Row[] {
  return [...links]
    .sort((a, b) => a.ts - b.ts)
    .map((l) => {
      const p = l.peer || 'me'
      const row: Row = { ts: l.ts }
      if (typeof l.rx_snr === 'number') row[`rx:${p}`] = l.rx_snr
      if (typeof l.tx_snr === 'number') row[`tx:${p}`] = l.tx_snr
      if (l.source === 'trace') row[`ok:${p}`] = l.ok ? 1 : 0
      return row
    })
}

/** Distinct peers with at least one sample in [from, to). */
export function peersHeard(links: LinkSample[], from: number, to: number): number {
  return new Set(links.filter((l) => l.peer && l.ts >= from && l.ts < to && (l.ok || l.source === 'neighbours')).map((l) => l.peer)).size
}

/** Share of traces in [from, to) that came back, or null when none were sent. */
export function traceReplyRate(links: LinkSample[], from: number, to: number): number | null {
  const t = links.filter((l) => l.source === 'trace' && l.peer && l.ts >= from && l.ts < to)
  return t.length ? t.filter((l) => l.ok).length / t.length : null
}

/** Bucket size that keeps a range to a readable number of points. */
export function autoBucket(spanMs: number): number {
  const h = 3_600_000
  if (spanMs <= 48 * h) return 0
  if (spanMs <= 14 * 24 * h) return h
  if (spanMs <= 60 * 24 * h) return 6 * h
  return 24 * h
}

/** One neighbour's link figures over a span. */
export interface PeerSummary {
  peer: string
  sent: number
  ok: number
  tx: number | null
  rx: number | null
  last: number | null
}

/** Per-neighbour trace replies and median SNR in both directions, in [from, to). */
export function peerSummaries(links: LinkSample[], from: number, to: number): Map<string, PeerSummary> {
  const out = new Map<string, PeerSummary & { txs: number[]; rxs: number[] }>()
  for (const l of links) {
    if (!l.peer || l.ts < from || l.ts >= to) continue
    let s = out.get(l.peer)
    if (!s) out.set(l.peer, (s = { peer: l.peer, sent: 0, ok: 0, tx: null, rx: null, last: null, txs: [], rxs: [] }))
    if (l.source === 'trace') {
      s.sent++
      if (l.ok) s.ok++
    }
    if (typeof l.tx_snr === 'number') s.txs.push(l.tx_snr)
    if (typeof l.rx_snr === 'number') s.rxs.push(l.rx_snr)
    if (l.ok || l.source === 'neighbours') s.last = Math.max(s.last ?? 0, l.ts)
  }
  const res = new Map<string, PeerSummary>()
  for (const [k, { txs, rxs, ...s }] of out) res.set(k, { ...s, tx: median(txs), rx: median(rxs) })
  return res
}
