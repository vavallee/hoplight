// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { HopNode, HopSegment, ReachedNode, RouteHistory, RouteHistoryEntry } from '../../../api/remoteTypes'
import type { PathHop } from '../../../api/types'
import { decodeLimit } from '../../../lib/loraLimits'

const hopName = (h: PathHop): string => {
  const ambiguous = (h.candidates?.length ?? 0) > 1
  const base = h.by !== 'unknown' && h.name ? h.name : h.hash
  return ambiguous ? `${base}?` : base
}

/** "Low Pass RPT → Tall Pine RPT": the relays of a stored route in order. A hash with no name is shown as the hash, an ambiguous one with a "?". */
export function chainLabel(e: Pick<RouteHistoryEntry, 'route' | 'path'>): string {
  if (e.route === 'direct') return 'Direct, no relay'
  if (e.route === 'unknown') return 'No stored route (flood)'
  return e.path.map(hopName).join(' → ')
}

export interface BandPeriod {
  /** Letter for the chain; the same chain keeps its letter when it comes back. */
  letter: string
  label: string
  entry: RouteHistoryEntry
  /** Clipped start and end, Unix ms, and as fractions of the range. */
  start: number
  end: number
  x0: number
  x1: number
  /** The route began before the range starts. */
  beganBefore: boolean
  /** It is the route in use now. */
  current: boolean
}

export interface BandMark {
  /** When the route changed, and where in the range. */
  at: number
  x: number
  from: string
  to: string
}

export interface HistoryBand {
  from: number
  to: number
  periods: BandPeriod[]
  marks: BandMark[]
  /** Changes inside the range: periods that started within it and replaced another. */
  changes: number
}

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'

/** The route history laid along [from, to]: one period per stretch, clipped to the range. */
export function historyBand(h: RouteHistory, from: number, to: number): HistoryBand {
  const span = Math.max(1, to - from)
  const letters = new Map<string, string>()
  const periods: BandPeriod[] = []
  const marks: BandMark[] = []
  const sig = (e: RouteHistoryEntry) => `${e.route}:${e.path.map((p) => p.key ?? p.hash).join(',')}`
  let prev: RouteHistoryEntry | null = null
  for (const e of h.routes) {
    const end = Math.min(e.until ?? to, to)
    const start = Math.max(e.first_seen, from)
    if (end >= from && start <= to) {
      const s = sig(e)
      if (!letters.has(s)) letters.set(s, LETTERS[letters.size % LETTERS.length])
      periods.push({
        letter: letters.get(s) ?? '?',
        label: chainLabel(e),
        entry: e,
        start,
        end,
        x0: (start - from) / span,
        x1: (end - from) / span,
        beganBefore: e.first_seen < from,
        current: e.until === null,
      })
      if (prev && e.first_seen >= from && e.first_seen <= to) marks.push({ at: e.first_seen, x: (e.first_seen - from) / span, from: chainLabel(prev), to: chainLabel(e) })
    }
    prev = e
  }
  return { from, to, periods, marks, changes: marks.length }
}

export const HOP_YOU = 'My radio'

function endName(n: HopNode): string {
  if (n.role === 'companion') return HOP_YOU
  const base = n.name || n.hash || (n.key ? n.key.slice(0, 8) : 'relay')
  return n.ambiguous && !n.name ? `${base}?` : base
}

/** "My radio → Low Pass RPT": the two ends of a hop. */
export const segmentTitle = (a: HopNode, b: HopNode) => `${endName(a)} → ${endName(b)}`

export interface HopPoint {
  ts: number
  fwd: number | null
  rev: number | null
  fwdMargin: number | null
  revMargin: number | null
  sf: number | null
}

export interface HopReading {
  snr: number
  margin: number | null
  ts: number
}

export interface HopPanel {
  index: number
  title: string
  points: HopPoint[]
  latest: { fwd: HopReading | null; rev: HopReading | null }
}

export interface HopSeries {
  panels: HopPanel[]
  from: number
  to: number
  /** One scale for every panel, so panels compare by eye. */
  yMin: number
  yMax: number
  limitDb: number | null
}

/** One small-multiples panel per hop of a route, on a common time and SNR scale that includes the decode limit. */
export function hopSeries(segments: HopSegment[], o: { from: number; to: number; limitDb: number | null; sf: number | null }): HopSeries {
  const margin = (snr: number | null, sf: number | null): number | null => {
    if (snr === null) return null
    const lim = sf !== null ? decodeLimit(sf) : o.limitDb
    return lim === null ? null : snr - lim
  }
  const values: number[] = o.limitDb === null ? [] : [o.limitDb]
  const panels = segments.map((s): HopPanel => {
    const points = s.samples
      .filter((p) => p.ts >= o.from && p.ts <= o.to)
      .sort((a, b) => a.ts - b.ts)
      .map((p) => ({ ts: p.ts, fwd: p.fwd_snr, rev: p.rev_snr, fwdMargin: margin(p.fwd_snr, p.sf ?? o.sf), revMargin: margin(p.rev_snr, p.sf ?? o.sf), sf: p.sf }))
    const latest = (pick: 'fwd' | 'rev'): HopReading | null => {
      for (let i = points.length - 1; i >= 0; i--) {
        const v = points[i][pick]
        if (v !== null) return { snr: v, margin: points[i][pick === 'fwd' ? 'fwdMargin' : 'revMargin'], ts: points[i].ts }
      }
      return null
    }
    for (const p of points) for (const v of [p.fwd, p.rev]) if (v !== null) values.push(v)
    return { index: s.index, title: segmentTitle(s.from, s.to), points, latest: { fwd: latest('fwd'), rev: latest('rev') } }
  })
  const lo = values.length ? Math.min(...values) : -10
  const hi = values.length ? Math.max(...values) : 10
  return { panels, from: o.from, to: o.to, yMin: Math.floor(lo - 2), yMax: Math.ceil(Math.max(hi + 2, lo + 6)), limitDb: o.limitDb }
}

const times = (n: number) => (n === 1 ? 'once' : `${n} times`)

/** One line on how this repeater sits on the path to a node: the evidence in words, never only an icon. */
export function reachedText(n: ReachedNode): string {
  const v = n.via[0]
  if (!v) return 'no evidence in range'
  let t: string
  if (v.evidence === 'out_path') t = `relay ${v.position} of ${v.of} on my radio's stored route to it`
  else if (v.of === 1) t = `the only relay in its advert, heard ${times(v.count)}`
  else t = `relay ${v.position} of ${v.of} in its adverts, heard ${times(v.count)}`
  if (v.ambiguous) t += '; the hop hash also fits another repeater, so this may be a different one'
  return t
}
