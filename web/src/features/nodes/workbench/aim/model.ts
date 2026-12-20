// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

// What the aiming view measures and how it compares marked positions. Pure
// functions: no React, no network.

import type { Marker, TraceResult } from '../../../../api/types'
import { marginDb } from '../../../../lib/loraLimits'
import { median } from '../../repeater/perf/series'
import { MIN_SAMPLES, compareValues, type Verdict } from '../compare'

/** What the loop measures: the link of this repeater to one neighbour, or my radio's link to this repeater. */
export type Target = { kind: 'radio'; key: string; name: string } | { kind: 'peer'; key: string; name: string }

/** One trace as the meter sees it. Margins are dB over the decode limit; null when that direction was not measured. */
export interface Reading {
  ts: number
  answered: boolean
  /** The repeater hears the other end. */
  rx: number | null
  /** The other end hears the repeater. */
  tx: number | null
  sf: number | null
}

/**
 * Margins from a trace result. `relays` is how many relay hashes come before
 * the repeater in the path. With a neighbour X the path is [relays, R, X, R,
 * relays reversed] and hop j's SNR is snrs[j] (the SNR at which the next node
 * heard the previous one), so X heard R at snrs[relays + 1] and R heard X at
 * snrs[relays + 2]. For my radio the path is [R]: R heard me at snrs[0] and I
 * heard R at snrs[1]. The decode limit is the trace's spreading factor, else the radio's.
 */
export function readingFromTrace(res: TraceResult, target: Target, relays: number, radioSf: number | null, ts: number): Reading {
  const sf = res.sf ?? radioSf
  if (!res.ok || !res.snrs) return { ts, answered: false, rx: null, tx: null, sf }
  const at = (i: number) => (i < res.snrs!.length ? marginDb(res.snrs![i], sf) : null)
  const [rx, tx] = target.kind === 'radio' ? [at(0), at(1)] : [at(relays + 2), at(relays + 1)]
  return { ts, answered: true, rx, tx, sf }
}

/** The smaller of the two margins of one reading; null unless both were measured. */
export const weakerOf = (r: Reading): number | null => (r.rx !== null && r.tx !== null ? Math.min(r.rx, r.tx) : null)

const nums = (xs: (number | null)[]) => xs.filter((x): x is number => x !== null)
const max = (xs: number[]) => (xs.length ? Math.max(...xs) : null)

export interface Summary {
  sent: number
  answered: number
  /** Readings with both directions measured: the ones that rank. */
  n: number
  medRx: number | null
  medTx: number | null
  peakRx: number | null
  peakTx: number | null
  medWeaker: number | null
  /** Weaker-direction margin of each reading with both directions, oldest first. */
  weaker: number[]
}

export function summarise(rs: Reading[]): Summary {
  const rx = nums(rs.map((r) => r.rx))
  const tx = nums(rs.map((r) => r.tx))
  const weaker = nums(rs.map(weakerOf))
  return { sent: rs.length, answered: rs.filter((r) => r.answered).length, n: weaker.length, medRx: median(rx), medTx: median(tx), peakRx: max(rx), peakTx: max(tx), medWeaker: median(weaker), weaker }
}

/** Most weaker-direction readings kept in a marker; the marker's readings object may be 2048 bytes of JSON at most. */
export const SNAPSHOT_SERIES = 60
const round1 = (x: number | null) => (x === null ? null : Math.round(x * 10) / 10)

/** The `readings` object saved with an antenna marker. `aim: 1` tells the view the marker is one of its positions. */
export function snapshot(target: Target, sf: number | null, s: Summary): Record<string, unknown> {
  return {
    aim: 1,
    target: target.key,
    target_name: target.name,
    target_kind: target.kind,
    sf,
    sent: s.sent,
    replies: s.answered,
    n: s.n,
    median_rx_db: round1(s.medRx),
    median_tx_db: round1(s.medTx),
    peak_rx_db: round1(s.peakRx),
    peak_tx_db: round1(s.peakTx),
    median_weaker_db: round1(s.medWeaker),
    weaker_db: s.weaker.slice(-SNAPSHOT_SERIES).map((x) => Math.round(x * 10) / 10),
  }
}

export interface Position {
  id: number
  /** Unix ms. */
  at: number
  label: string
  targetKey: string
  targetName: string
  sf: number | null
  sent: number
  answered: number
  n: number
  medRx: number | null
  medTx: number | null
  peakRx: number | null
  peakTx: number | null
  medWeaker: number | null
  weaker: number[]
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** A saved position from a marker; null for markers that carry no aiming snapshot. */
export function positionFromMarker(m: Marker): Position | null {
  const r = m.readings
  if (!r || r.aim !== 1) return null
  return {
    id: m.id,
    at: Date.parse(m.at),
    label: m.label,
    targetKey: typeof r.target === 'string' ? r.target : '',
    targetName: typeof r.target_name === 'string' ? r.target_name : '',
    sf: num(r.sf),
    sent: num(r.sent) ?? 0,
    answered: num(r.replies) ?? 0,
    n: num(r.n) ?? 0,
    medRx: num(r.median_rx_db),
    medTx: num(r.median_tx_db),
    peakRx: num(r.peak_rx_db),
    peakTx: num(r.peak_tx_db),
    medWeaker: num(r.median_weaker_db),
    weaker: Array.isArray(r.weaker_db) ? r.weaker_db.filter((x): x is number => typeof x === 'number') : [],
  }
}

export interface RankedPosition {
  pos: Position
  /** Against the best position, by the rule in compare.ts; null for the best itself. "lower" means lower than the best. */
  verdict: Verdict | null
  /** median(this) - median(best) of the weaker-direction margin, dB. */
  diff: number | null
}

export interface Ranking {
  ranked: RankedPosition[]
  /** Positions with too few readings to rank. */
  unranked: Position[]
  warning: string | null
}

/**
 * Positions best first by the median margin of the weaker direction (a link is
 * as good as its worse direction). A position needs MIN_SAMPLES readings with
 * both directions to rank; fewer are listed apart. Each ranked position is
 * compared with the best by compareValues, so "within scatter" means the two
 * are not told apart by these readings.
 */
export function rankPositions(ps: Position[]): Ranking {
  const ok = ps.filter((p) => p.n >= MIN_SAMPLES && p.medWeaker !== null && p.weaker.length >= MIN_SAMPLES)
  const unranked = ps.filter((p) => !ok.includes(p))
  const sorted = [...ok].sort((a, b) => b.medWeaker! - a.medWeaker! || b.n - a.n || a.at - b.at)
  const best = sorted[0]
  const ranked: RankedPosition[] = sorted.map((pos, i) => {
    if (i === 0 || !best) return { pos, verdict: null, diff: null }
    const d = compareValues(best.weaker, pos.weaker)
    return { pos, verdict: d.verdict, diff: d.diff }
  })
  let warning: string | null = null
  if (unranked.length > 0) warning = `${unranked.length === 1 ? 'One position has' : `${unranked.length} positions have`} fewer than ${MIN_SAMPLES} readings with both directions: too few to rank, listed below. Keep the loop running at a position until it has ${MIN_SAMPLES} before you mark it.`
  if (ranked.length === 1 && ps.length > 1) warning = `Only one position has enough readings to rank, so there is nothing to compare it with yet. ${warning ?? ''}`.trim()
  return { ranked, unranked, warning }
}
