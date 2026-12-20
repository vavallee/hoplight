// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { Marker, TraceResult } from '../../../../api/types'
import { MIN_SAMPLES } from '../compare'
import { positionFromMarker, rankPositions, readingFromTrace, snapshot, summarise, type Position, type Reading, type Target } from './model'

const trace = (snrs: number[] | null, ok = true, sf: number | null = 7): TraceResult => ({ id: 1, ok, path: [], hash_size: 1, snrs, duration_ms: 900, sf, route: 'direct' })
const peer: Target = { kind: 'peer', key: 'cd'.repeat(32), name: 'Mill Creek RPT' }
const radio: Target = { kind: 'radio', key: 'ab'.repeat(32), name: 'My radio' }

describe('readingFromTrace', () => {
  it('reads a neighbour trace [R, X, R]: X hears R at index 1, R hears X at index 2, as margins over the SF7 limit (-7.5 dB)', () => {
    const r = readingFromTrace(trace([-3, 1.5, 4]), peer, 0, null, 100)
    expect(r).toEqual({ ts: 100, answered: true, rx: 4 + 7.5, tx: 1.5 + 7.5, sf: 7 })
  })
  it('skips the relays in front on a remote route', () => {
    const r = readingFromTrace(trace([0, 0, 9, -2, 1, 5, 6]), peer, 2, null, 1)
    expect(r.tx).toBeCloseTo(-2 + 7.5)
    expect(r.rx).toBeCloseTo(1 + 7.5)
  })
  it('reads my radio and the repeater [R]: R hears me at index 0, I hear R at index 1', () => {
    const r = readingFromTrace(trace([2, -1]), radio, 0, null, 1)
    expect(r.rx).toBeCloseTo(2 + 7.5)
    expect(r.tx).toBeCloseTo(-1 + 7.5)
  })
  it('uses the radio SF when the trace has none, and gives null margins when there is no SF at all', () => {
    expect(readingFromTrace(trace([0, 0, 0], true, null), peer, 0, 8, 1).rx).toBe(10)
    expect(readingFromTrace(trace([0, 0, 0], true, null), peer, 0, null, 1).rx).toBeNull()
  })
  it('a trace that did not return is an unanswered reading with no margins', () => {
    expect(readingFromTrace(trace(null, false), peer, 0, 7, 5)).toEqual({ ts: 5, answered: false, rx: null, tx: null, sf: 7 })
  })
  it('a short snrs list leaves the missing direction null', () => {
    const r = readingFromTrace(trace([0, 3]), peer, 0, null, 1)
    expect(r.tx).toBeCloseTo(10.5)
    expect(r.rx).toBeNull()
  })
})

const rd = (rx: number | null, tx: number | null, ts = 0): Reading => ({ ts, answered: rx !== null || tx !== null, rx, tx, sf: 7 })

describe('summarise', () => {
  it('gives medians, peaks and the weaker-direction series; counts only readings with both directions', () => {
    const s = summarise([rd(10, 6), rd(12, 8), rd(null, 5), rd(14, 4), { ...rd(null, null), answered: false }])
    expect(s).toMatchObject({ sent: 5, answered: 4, n: 3, medRx: 12, medTx: 5.5, peakRx: 14, peakTx: 8, weaker: [6, 8, 4], medWeaker: 6 })
  })
  it('is empty-safe', () => {
    expect(summarise([])).toMatchObject({ sent: 0, answered: 0, n: 0, medRx: null, medWeaker: null, peakRx: null, weaker: [] })
  })
})

describe('snapshot and positionFromMarker', () => {
  const many = Array.from({ length: 70 }, (_, i) => rd(10 + (i % 3), 8 + (i % 2)))
  it('round-trips through a marker and stays under the 2048-byte limit', () => {
    const rds = snapshot(peer, 7, summarise(many))
    expect(JSON.stringify(rds).length).toBeLessThan(2048)
    expect(rds.weaker_db).toHaveLength(60)
    const m: Marker = { id: 4, public_key: radio.key, at: new Date(5000).toISOString(), kind: 'antenna', label: 'bracket, 30 cm higher', note: '', readings: rds, created_by: null, created_at: '' }
    const p = positionFromMarker(m)!
    expect(p).toMatchObject({ id: 4, label: 'bracket, 30 cm higher', n: 70, targetKey: peer.key, sf: 7 })
    expect(p.medWeaker).toBe(summarise(many).medWeaker)
  })
  it('ignores markers that carry no aiming snapshot', () => {
    expect(positionFromMarker({ id: 1, public_key: 'x', at: '', kind: 'antenna', label: 'a', note: '', created_by: null, created_at: '' })).toBeNull()
    expect(positionFromMarker({ id: 1, public_key: 'x', at: '', kind: 'antenna', label: 'a', note: '', readings: { snr_db: 3 }, created_by: null, created_at: '' })).toBeNull()
  })
})

const pos = (id: number, med: number, n: number, jitter = 0.4): Position => ({
  id,
  at: id * 1000,
  label: `P${id}`,
  targetKey: peer.key,
  targetName: peer.name,
  sf: 7,
  sent: n + 2,
  answered: n,
  n,
  medRx: med + 1,
  medTx: med,
  peakRx: med + 3,
  peakTx: med + 2,
  medWeaker: med,
  weaker: Array.from({ length: Math.min(n, 60) }, (_, i) => med + (i % 2 ? jitter : -jitter)),
})

describe('rankPositions', () => {
  it('ranks by the median of the weaker direction, best first, and compares each with the best by the compare.ts rule', () => {
    const r = rankPositions([pos(1, 6, 20), pos(2, 11, 20), pos(3, 6.1, 20)])
    expect(r.ranked.map((x) => x.pos.id)).toEqual([2, 3, 1])
    expect(r.ranked[0]!.verdict).toBeNull()
    expect(r.ranked[1]!.verdict).toBe('lower')
    expect(r.ranked[1]!.diff).toBeCloseTo(-4.9, 1)
    expect(r.warning).toBeNull()
  })
  it('says within scatter for positions that differ by less than their scatter', () => {
    const noisy = (id: number, med: number): Position => ({ ...pos(id, med, 20), weaker: Array.from({ length: 20 }, (_, i) => med + ((i * 7) % 11) - 5) })
    const r = rankPositions([noisy(1, 8), noisy(2, 8.2)])
    expect(r.ranked[1]!.verdict).toBe('within scatter')
  })
  it(`does not rank a position with fewer than ${MIN_SAMPLES} readings, lists it apart, and warns`, () => {
    const r = rankPositions([pos(1, 6, 20), pos(2, 12, MIN_SAMPLES - 1)])
    expect(r.ranked.map((x) => x.pos.id)).toEqual([1])
    expect(r.unranked.map((p) => p.id)).toEqual([2])
    expect(r.warning).toMatch(/fewer than 8 readings/i)
  })
  it('with one rankable position says so instead of naming a winner', () => {
    const r = rankPositions([pos(1, 6, 20), pos(2, 12, 3)])
    expect(r.warning).toMatch(/only one/i)
  })
  it('an empty list ranks nothing and warns about nothing', () => {
    expect(rankPositions([])).toEqual({ ranked: [], unranked: [], warning: null })
  })
})
