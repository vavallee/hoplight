// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { LinkSample } from '../../../api/types'
import { decodeLimit } from '../../../lib/loraLimits'
import {
  bootstrapMedianDiff,
  compareRates,
  compareValues,
  describeDifference,
  describeHours,
  describeRate,
  hoursMix,
  mad,
  mulberry32,
  neighbourChanges,
  pooledMad,
  sharedHours,
  windowAround,
  type Win,
} from './compare'

const H = 3_600_000
const D = 24 * H
const utcHour = (ts: number) => new Date(ts).getUTCHours()

/** Deterministic Gaussian from the same generator the code uses. */
function gauss(rnd: () => number): number {
  const u = Math.max(rnd(), 1e-12)
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rnd())
}

describe('robust statistics', () => {
  it('mad is the scaled median absolute deviation', () => {
    expect(mad([1, 2, 3, 4, 100])).toBeCloseTo(1.4826 * 1, 4)
    expect(mad([])).toBeNull()
    expect(mad([5])).toBe(0)
  })
  it('pooled mad pools the two windows around their own medians', () => {
    const a = [0, 1, 2, 3, 4] // median 2, abs dev 2 1 0 1 2
    const b = [100, 101, 102, 103, 104] // same spread, far away
    expect(pooledMad(a, b)).toBeCloseTo(1.4826, 4)
  })
  it('the seeded generator is repeatable', () => {
    const r1 = mulberry32(7)
    const r2 = mulberry32(7)
    expect([r1(), r1(), r1()]).toEqual([r2(), r2(), r2()])
    expect(mulberry32(8)()).not.toBe(mulberry32(7)())
  })
  it('bootstrap of the median difference is the same on every call', () => {
    const a = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
    const b = a.map((x) => x + 3)
    const one = bootstrapMedianDiff(a, b)
    expect(bootstrapMedianDiff(a, b)).toEqual(one)
    expect(one.lo).toBeLessThanOrEqual(3)
    expect(one.hi).toBeGreaterThanOrEqual(3)
  })
})

describe('compareValues verdicts', () => {
  const rnd = mulberry32(11)
  const noisy = (centre: number, n: number) => Array.from({ length: n }, () => centre + 1.2 * gauss(rnd))
  it('calls a shift much larger than the scatter higher, with interval and counts', () => {
    const d = compareValues(noisy(10, 100), noisy(15, 90))
    expect(d.verdict).toBe('higher')
    expect(d.diff).toBeGreaterThan(4)
    expect(d.lo).toBeGreaterThan(0)
    expect([d.nA, d.nB]).toEqual([100, 90])
  })
  it('calls a shift in the other direction lower', () => {
    expect(compareValues(noisy(15, 100), noisy(10, 90)).verdict).toBe('lower')
  })
  it('says within scatter when nothing moved', () => {
    const d = compareValues(noisy(10, 100), noisy(10, 90))
    expect(d.verdict).toBe('within scatter')
  })
  it('says within scatter for a real but tiny shift smaller than the scatter, even when the interval excludes zero', () => {
    const d = compareValues(noisy(10, 4000), noisy(10.4, 4000))
    expect(d.lo).toBeGreaterThan(0) // the interval alone would call it a change
    expect(Math.abs(d.diff ?? 0)).toBeLessThan(d.scatter ?? 0)
    expect(d.verdict).toBe('within scatter')
  })
  it('needs 8 samples in each window and does not call fewer a measurement', () => {
    expect(compareValues([1, 2, 3, 4, 5, 6, 7], noisy(20, 50)).verdict).toBe('too few samples')
    expect(compareValues(noisy(20, 50), []).verdict).toBe('too few samples')
    expect(compareValues([], []).diff).toBeNull()
  })
  it('wide scatter hides a shift that tight scatter would show', () => {
    const tightA = Array.from({ length: 40 }, (_, i) => 10 + (i % 5) * 0.1)
    const tightB = tightA.map((v) => v + 2)
    expect(compareValues(tightA, tightB).verdict).toBe('higher')
    const wideA = Array.from({ length: 40 }, (_, i) => 10 + ((i * 7) % 11) - 5)
    const wideB = wideA.map((v) => v + 2)
    expect(compareValues(wideA, wideB).verdict).toBe('within scatter')
  })
  it('is repeatable', () => {
    const a = noisy(10, 60)
    const b = noisy(12, 60)
    expect(compareValues(a, b)).toEqual(compareValues(a, b))
  })
})

describe('compareRates', () => {
  const flags = (ok: number, n: number) => Array.from({ length: n }, (_, i) => i < ok)
  it('flags a large change in reply rate', () => {
    const r = compareRates(flags(10, 40), flags(36, 40))
    expect(r.verdict).toBe('higher')
    expect(r.rateA).toBeCloseTo(0.25)
    expect(r.rateB).toBeCloseTo(0.9)
  })
  it('keeps a small change within scatter and few samples as too few', () => {
    expect(compareRates(flags(36, 40), flags(37, 40)).verdict).toBe('within scatter')
    expect(compareRates(flags(2, 4), flags(40, 40)).verdict).toBe('too few samples')
  })
})

describe('describeDifference', () => {
  it('gives interval, scatter and counts for a clear change', () => {
    const d = { nA: 100, nB: 90, medA: 5, medB: 11, diff: 6, lo: 5.5, hi: 6.5, scatter: 1.3, verdict: 'higher' as const }
    const s = describeDifference(d, 'dB')
    expect(s).toContain('+6.0 dB')
    expect(s).toContain('5.5 to 6.5')
    expect(s).toContain('1.3 dB')
    expect(s).toContain('100')
    expect(s).toContain('90')
    expect(s).not.toMatch(/better|worse|improv/i)
  })
  it('says within scatter in words', () => {
    const d = { nA: 100, nB: 90, medA: 5, medB: 5.3, diff: 0.3, lo: -0.2, hi: 0.8, scatter: 1.3, verdict: 'within scatter' as const }
    expect(describeDifference(d, 'dB')).toMatch(/within scatter/i)
  })
  it('says too few samples with the counts', () => {
    const d = { nA: 3, nB: 90, medA: 5, medB: 5.3, diff: 0.3, lo: null, hi: null, scatter: null, verdict: 'too few samples' as const }
    expect(describeDifference(d, 'dB')).toMatch(/too few samples.*3/i)
  })
  it('describes a rate in percentage points', () => {
    const r = compareRates(Array.from({ length: 40 }, (_, i) => i < 10), Array.from({ length: 40 }, (_, i) => i < 36))
    expect(describeRate(r)).toMatch(/\+65 percentage points/)
  })
})

describe('windows and hours of day', () => {
  it('windowAround a marker takes a span each side and clips the later one at now', () => {
    const m = 100 * D + 14 * H
    const now = m + 6 * D
    expect(windowAround(m, 7 * D, now)).toEqual({ a: { from: m - 7 * D, to: m }, b: { from: m, to: now } })
    expect(windowAround(m, 3 * D, now).b).toEqual({ from: m, to: m + 3 * D })
  })
  it('hoursMix is the share of readings between 06:00 and 18:00', () => {
    const day = Array.from({ length: 10 }, (_, i) => 8 * H + i * 1000)
    const night = Array.from({ length: 10 }, (_, i) => 22 * H + i * 1000)
    expect(hoursMix([...day, ...night], utcHour)).toBeCloseTo(0.5)
    expect(hoursMix([], utcHour)).toBeNull()
  })
  it('sharedHours keeps only the hours both windows have readings in', () => {
    const a = [8 * H, 9 * H, 10 * H, 11 * H]
    const b = [10 * H, 11 * H, 12 * H]
    expect([...sharedHours(a, b, utcHour)].sort((x, y) => x - y)).toEqual([10, 11])
  })
})

// --- the seeded simulator case ------------------------------------------------

const NAMES = ['Quarry Gate RPT', 'Mill Creek RPT', 'Hawk Point RPT', 'Stone Bridge RPT', 'Elm Crossing RPT', 'Fox Run RPT']
const BASE = [14, 8, 7, 9, -2, 1] // margin in dB before the move, SF7
const STEP = [0, 6, 5, 0, 0, 0]

/** Fourteen days of 15-minute neighbour readings ending now, with +6 and +5 dB on two links at the move. */
function seeded(moveAt: number, now: number): LinkSample[] {
  const rnd = mulberry32(42)
  const out: LinkSample[] = []
  const lim = decodeLimit(7) as number
  for (let ts = now - 14 * D; ts <= now; ts += 15 * 60_000) {
    const hour = new Date(ts).getUTCHours() + new Date(ts).getUTCMinutes() / 60
    const diurnal = Math.sin((2 * Math.PI * (hour - 9)) / 24) // about +/-1 dB, peak mid-afternoon
    NAMES.forEach((name, i) => {
      const step = ts >= moveAt ? STEP[i] : 0
      const m = BASE[i] + diurnal + step + 1.2 * gauss(rnd)
      out.push({ ts, peer: name, source: 'neighbours', ok: true, rx_snr: m + lim, tx_snr: m + lim + (i === 3 ? -9 : 0) + 0.3 * gauss(rnd), route: 'direct', via: [], from: name, to: 'repeater', sf: 7 })
    })
  }
  return out
}

describe('neighbourChanges on the seeded antenna move', () => {
  const now = Date.UTC(2030, 5, 20, 9, 0)
  const move = Date.UTC(2030, 5, 14, 14, 0)
  const links = seeded(move, now)
  const { a, b } = windowAround(move, 6 * D, now)

  it('finds Mill Creek and Hawk Point about 6 and 5 dB stronger and leaves the others within scatter', () => {
    const rows = neighbourChanges(links, a, b, { hourOf: utcHour })
    const by = new Map(rows.map((r) => [r.peer, r]))
    expect(rows).toHaveLength(6)
    const mill = by.get('Mill Creek RPT')!
    const hawk = by.get('Hawk Point RPT')!
    expect(mill.rx.verdict).toBe('higher')
    expect(mill.rx.diff).toBeGreaterThan(5.4)
    expect(mill.rx.diff).toBeLessThan(6.6)
    expect(hawk.rx.verdict).toBe('higher')
    expect(hawk.rx.diff).toBeGreaterThan(4.4)
    expect(hawk.rx.diff).toBeLessThan(5.6)
    for (const n of ['Quarry Gate RPT', 'Stone Bridge RPT', 'Elm Crossing RPT', 'Fox Run RPT']) {
      expect(by.get(n)!.rx.verdict, n).toBe('within scatter')
      expect(by.get(n)!.tx.verdict, n).toBe('within scatter')
    }
    expect(mill.rx.nA).toBeGreaterThan(400)
    expect(mill.rx.nB).toBeGreaterThan(400)
  })

  it('reports no neighbours gained or lost, and never ranks a count', () => {
    const rows = neighbourChanges(links, a, b, { hourOf: utcHour })
    expect(rows.every((r) => r.heardA && r.heardB)).toBe(true)
  })

  it('lists a neighbour heard only in B as gained and one heard only in A as lost', () => {
    const extra: LinkSample[] = [
      ...links,
      { ts: a.from + 5 * H, peer: 'Old Gate RPT', source: 'neighbours', ok: true, rx_snr: 3, route: 'direct', via: [], from: 'Old Gate RPT', to: 'repeater', sf: 7 },
      { ts: b.from + 5 * H, peer: 'New Gate RPT', source: 'neighbours', ok: true, rx_snr: 3, route: 'direct', via: [], from: 'New Gate RPT', to: 'repeater', sf: 7 },
    ]
    const rows = neighbourChanges(extra, a, b, { hourOf: utcHour })
    expect(rows.find((r) => r.peer === 'Old Gate RPT')).toMatchObject({ heardA: true, heardB: false })
    expect(rows.find((r) => r.peer === 'New Gate RPT')).toMatchObject({ heardA: false, heardB: true })
    expect(rows.find((r) => r.peer === 'New Gate RPT')!.rx.verdict).toBe('too few samples')
  })

  it('flags a row whose spreading factor differs between the windows', () => {
    const sfChange = links.map((l) => (l.ts >= move ? { ...l, sf: 8 } : l))
    const rows = neighbourChanges(sfChange, a, b, { hourOf: utcHour })
    expect(rows.every((r) => r.sfChanged)).toBe(true)
  })

  it('is the same on every call', () => {
    expect(neighbourChanges(links, a, b, { hourOf: utcHour })).toEqual(neighbourChanges(links, a, b, { hourOf: utcHour }))
  })
})

describe('the afternoon dip that is not an antenna effect', () => {
  // Readings that fall by 3 dB every afternoon (12:00 to 18:00) and nothing else.
  const rnd = mulberry32(5)
  const day = (d: number, hours: number[]) => hours.map((h) => d * D + h * H + 5 * 60_000)
  const sample = (ts: number): LinkSample => {
    const afternoon = utcHour(ts) >= 12 && utcHour(ts) < 18
    return { ts, peer: 'Quarry Gate RPT', source: 'neighbours', ok: true, rx_snr: 10 - (afternoon ? 3 : 0) + 0.5 * gauss(rnd), route: 'direct', via: [], from: 'x', to: 'y', sf: 7 }
  }
  const all = Array.from({ length: 24 }, (_, h) => h)
  const a: Win = { from: 100 * D, to: 105 * D }
  const b: Win = { from: 105 * D, to: 110 * D }
  const links = [
    ...[100, 101, 102, 103, 104].flatMap((d) => day(d, all).map(sample)), // A: every hour
    ...[105, 106, 107, 108, 109].flatMap((d) => day(d, [12, 13, 14, 15, 16, 17]).map(sample)), // B: afternoons only
  ]
  it('looks like a change over different hours and warns about it', () => {
    const rows = neighbourChanges(links, a, b, { hourOf: utcHour })
    expect(rows[0].rx.verdict).toBe('lower')
    const tsA = links.filter((l) => l.ts < b.from).map((l) => l.ts)
    const tsB = links.filter((l) => l.ts >= b.from).map((l) => l.ts)
    expect(Math.abs((hoursMix(tsA, utcHour) ?? 0) - (hoursMix(tsB, utcHour) ?? 0))).toBeGreaterThan(0.25)
  })
  it('is within scatter once only the hours both windows have are compared', () => {
    const tsA = links.filter((l) => l.ts < b.from).map((l) => l.ts)
    const tsB = links.filter((l) => l.ts >= b.from).map((l) => l.ts)
    const hours = sharedHours(tsA, tsB, utcHour)
    expect([...hours].sort((x, y) => x - y)).toEqual([12, 13, 14, 15, 16, 17])
    const rows = neighbourChanges(links, a, b, { hourOf: utcHour, hours })
    expect(rows[0].rx.verdict).toBe('within scatter')
  })
})

describe('describeHours', () => {
  it('writes runs of hours as ranges', () => {
    expect(describeHours(new Set([12, 13, 14, 15, 16, 17]))).toBe('12:00 to 18:00')
    expect(describeHours(new Set([0, 1, 2, 22, 23]))).toBe('22:00 to 03:00')
    expect(describeHours(new Set([3, 4, 9]))).toBe('03:00 to 05:00, 09:00 to 10:00')
    expect(describeHours(new Set())).toBe('no hours')
    expect(describeHours(new Set(Array.from({ length: 24 }, (_, h) => h)))).toBe('all hours')
  })
})
