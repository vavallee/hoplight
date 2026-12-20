// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

// Statistics for the antenna experiment: does a figure differ between window A
// (before) and window B (after) by more than its own scatter? Pure functions,
// no React. Nothing here says "better": whether a higher or lower figure is
// wanted depends on the figure and is left to the reader.

import type { LinkSample } from '../../../api/types'
import { marginDb } from '../../../lib/loraLimits'
import type { Row } from '../repeater/historySeries'
import { median } from '../repeater/perf/series'

/** Fewest samples in each window before a difference is stated at all. */
export const MIN_SAMPLES = 8
/** Smallest change in a reply rate that is called a change (10 percentage points). */
export const MIN_RATE_STEP = 0.1
/** Resamples in the bootstrap. */
export const BOOTSTRAP_ITERATIONS = 1000
/** Fixed seed, so the same data always gives the same interval. */
export const BOOTSTRAP_SEED = 20240611

/** A half-open time window [from, to) in Unix ms. */
export interface Win {
  from: number
  to: number
}

export type Verdict = 'higher' | 'lower' | 'within scatter' | 'too few samples'

/** Seeded generator (mulberry32): the same seed gives the same sequence. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const MAD_SCALE = 1.4826 // makes the MAD equal the standard deviation for normal data

/** Scaled median absolute deviation: a spread that one odd reading cannot move. Null for no values. */
export function mad(xs: number[]): number | null {
  const m = median(xs)
  if (m === null) return null
  return MAD_SCALE * (median(xs.map((x) => Math.abs(x - m))) ?? 0)
}

/** Spread of both windows together, each around its own median (so a shift between them does not count as spread). */
export function pooledMad(a: number[], b: number[]): number | null {
  const ma = median(a)
  const mb = median(b)
  const devs = [...(ma === null ? [] : a.map((x) => Math.abs(x - ma))), ...(mb === null ? [] : b.map((x) => Math.abs(x - mb)))]
  const m = median(devs)
  return m === null ? null : MAD_SCALE * m
}

function medianSorted(s: Float64Array): number {
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

function resampleMedian(src: number[], rnd: () => number, buf: Float64Array): number {
  const n = src.length
  for (let i = 0; i < n; i++) buf[i] = src[Math.floor(rnd() * n)]
  buf.sort()
  return medianSorted(buf)
}

/** 95 % percentile interval of median(b) - median(a), by bootstrap with a seeded generator. */
export function bootstrapMedianDiff(a: number[], b: number[], opts: { iterations?: number; seed?: number } = {}): { lo: number; hi: number } {
  const iterations = opts.iterations ?? BOOTSTRAP_ITERATIONS
  const rnd = mulberry32(opts.seed ?? BOOTSTRAP_SEED)
  const bufA = new Float64Array(a.length)
  const bufB = new Float64Array(b.length)
  const diffs = new Float64Array(iterations)
  for (let i = 0; i < iterations; i++) diffs[i] = resampleMedian(b, rnd, bufB) - resampleMedian(a, rnd, bufA)
  diffs.sort()
  return { lo: diffs[Math.floor(0.025 * (iterations - 1))], hi: diffs[Math.ceil(0.975 * (iterations - 1))] }
}

/** The difference in median between two windows for one figure. */
export interface Difference {
  nA: number
  nB: number
  medA: number | null
  medB: number | null
  /** median(B) - median(A). */
  diff: number | null
  /** 95 % bootstrap interval of the difference; null when there are too few samples. */
  lo: number | null
  hi: number | null
  /** Pooled scatter (scaled MAD) of the two windows. */
  scatter: number | null
  verdict: Verdict
}

/**
 * Compares a figure in two windows. A change is called `higher` or `lower`
 * only when the bootstrap interval of the median difference excludes zero and
 * the difference is larger than the pooled scatter; with fewer than
 * MIN_SAMPLES in either window the verdict is `too few samples`, never
 * `within scatter`, because nothing was measured.
 */
export function compareValues(a: number[], b: number[], opts: { minN?: number; iterations?: number; seed?: number } = {}): Difference {
  const minN = opts.minN ?? MIN_SAMPLES
  const medA = median(a)
  const medB = median(b)
  const diff = medA === null || medB === null ? null : medB - medA
  const base = { nA: a.length, nB: b.length, medA, medB, diff }
  if (a.length < minN || b.length < minN || diff === null) return { ...base, lo: null, hi: null, scatter: null, verdict: 'too few samples' }
  const { lo, hi } = bootstrapMedianDiff(a, b, opts)
  const scatter = pooledMad(a, b) ?? 0
  const clear = (lo > 0 || hi < 0) && Math.abs(diff) > scatter
  return { ...base, lo, hi, scatter, verdict: clear ? (diff > 0 ? 'higher' : 'lower') : 'within scatter' }
}

/** The difference in a share (reply rate) between two windows. */
export interface RateDifference {
  nA: number
  nB: number
  rateA: number | null
  rateB: number | null
  diff: number | null
  lo: number | null
  hi: number | null
  verdict: Verdict
}

function rate(xs: boolean[]): number | null {
  return xs.length ? xs.filter(Boolean).length / xs.length : null
}

/** Compares a reply rate: clear when the bootstrap interval excludes zero and the change is at least MIN_RATE_STEP. */
export function compareRates(a: boolean[], b: boolean[], opts: { minN?: number; iterations?: number; seed?: number } = {}): RateDifference {
  const minN = opts.minN ?? MIN_SAMPLES
  const rateA = rate(a)
  const rateB = rate(b)
  const diff = rateA === null || rateB === null ? null : rateB - rateA
  const base = { nA: a.length, nB: b.length, rateA, rateB, diff }
  if (a.length < minN || b.length < minN || diff === null) return { ...base, lo: null, hi: null, verdict: 'too few samples' }
  const iterations = opts.iterations ?? BOOTSTRAP_ITERATIONS
  const rnd = mulberry32(opts.seed ?? BOOTSTRAP_SEED)
  const okA = a.filter(Boolean).length
  const okB = b.filter(Boolean).length
  const draw = (ok: number, n: number) => {
    let k = 0
    for (let i = 0; i < n; i++) if (rnd() * n < ok) k++
    return k / n
  }
  const diffs = new Float64Array(iterations)
  for (let i = 0; i < iterations; i++) diffs[i] = draw(okB, b.length) - draw(okA, a.length)
  diffs.sort()
  const lo = diffs[Math.floor(0.025 * (iterations - 1))]
  const hi = diffs[Math.ceil(0.975 * (iterations - 1))]
  const clear = (lo > 0 || hi < 0) && Math.abs(diff) >= MIN_RATE_STEP
  return { ...base, lo, hi, verdict: clear ? (diff > 0 ? 'higher' : 'lower') : 'within scatter' }
}

const sign = (v: number, digits: number) => `${v > 0 ? '+' : ''}${v.toFixed(digits)}`

/**
 * One plain sentence for a difference: the change, its interval, the scatter
 * and both sample counts. `words` replaces "higher" and "lower" (for example
 * "stronger" and "weaker" for a margin).
 */
export function describeDifference(d: Difference, unit: string, words: { up: string; down: string } = { up: 'higher', down: 'lower' }, digits = 1): string {
  const u = unit ? ` ${unit}` : ''
  const counts = `n = ${d.nA} in A, ${d.nB} in B`
  if (d.verdict === 'too few samples' || d.diff === null) return `Too few samples to say: ${counts} (at least ${MIN_SAMPLES} in each window).`
  const interval = `interval ${d.lo!.toFixed(digits)} to ${d.hi!.toFixed(digits)}${u}`
  const scatter = `scatter ${d.scatter!.toFixed(digits)}${u}`
  if (d.verdict === 'within scatter') return `Within scatter: median changed ${sign(d.diff, digits)}${u} (${interval}), against ${scatter}; ${counts}.`
  return `${sign(d.diff, digits)}${u}, ${d.verdict === 'higher' ? words.up : words.down} in B, larger than the scatter (${interval}; ${scatter}; ${counts}).`
}

/** The same for a reply rate, in percentage points. */
export function describeRate(r: RateDifference): string {
  const counts = `n = ${r.nA} in A, ${r.nB} in B`
  if (r.verdict === 'too few samples' || r.diff === null) return `Too few samples to say: ${counts} (at least ${MIN_SAMPLES} in each window).`
  const pp = (v: number) => (v * 100).toFixed(0)
  const interval = `interval ${pp(r.lo!)} to ${pp(r.hi!)} points`
  if (r.verdict === 'within scatter') return `Within scatter: reply rate changed ${sign(r.diff * 100, 0)} percentage points (${interval}); ${counts}.`
  return `${sign(r.diff * 100, 0)} percentage points, ${r.verdict} in B (${interval}; ${counts}).`
}

// --- windows -------------------------------------------------------------------

/** Windows before and after a marker: `span` each side, the later one cut off at `now`. */
export function windowAround(marker: number, span: number, now: number): { a: Win; b: Win } {
  return { a: { from: marker - span, to: marker }, b: { from: marker, to: Math.min(marker + span, now) } }
}

const inWin = (ts: number, w: Win) => ts >= w.from && ts < w.to

/** Hour of day of a time, in the browser's time zone. */
export const localHour = (ts: number): number => new Date(ts).getHours()

/** Share of the readings taken between 06:00 and 18:00; null when there are none. */
export function hoursMix(times: number[], hourOf: (ts: number) => number = localHour): number | null {
  if (!times.length) return null
  return times.filter((t) => hourOf(t) >= 6 && hourOf(t) < 18).length / times.length
}

/** The hours of day in which both windows have at least `minPerHour` readings. */
export function sharedHours(timesA: number[], timesB: number[], hourOf: (ts: number) => number = localHour, minPerHour = 1): Set<number> {
  const count = (ts: number[]) => {
    const c = new Array<number>(24).fill(0)
    for (const t of ts) c[hourOf(t)]++
    return c
  }
  const ca = count(timesA)
  const cb = count(timesB)
  const out = new Set<number>()
  for (let h = 0; h < 24; h++) if (ca[h] >= minPerHour && cb[h] >= minPerHour) out.add(h)
  return out
}

export interface CompareOpts {
  hourOf?: (ts: number) => number
  /** Keep only readings taken in these hours of day. */
  hours?: Set<number>
  minN?: number
  iterations?: number
  seed?: number
}

function keep(ts: number, w: Win, o: CompareOpts): boolean {
  return inWin(ts, w) && (!o.hours || o.hours.has((o.hourOf ?? localHour)(ts)))
}

// --- per neighbour -------------------------------------------------------------

export interface NeighbourChange {
  peer: string
  /** Heard at all (a trace reply or a neighbour-table reading) in each window. */
  heardA: boolean
  heardB: boolean
  /** Margin over the decode limit when the repeater hears this neighbour. */
  rx: Difference
  /** Margin when this neighbour hears the repeater. */
  tx: Difference
  reply: RateDifference
  /** The spreading factor differs between the windows; margins are compared, not raw SNR. */
  sfChanged: boolean
}

function sfSet(ls: LinkSample[]): string {
  return [...new Set(ls.map((l) => l.sf).filter((s): s is number => typeof s === 'number'))].sort().join(',')
}

/**
 * One row per neighbour: median margin in each direction in A and in B, the
 * change with its interval, the trace reply rate, and whether the neighbour
 * was heard in each window. A sample without a recorded spreading factor has
 * no margin and is left out of the margin figures.
 */
export function neighbourChanges(links: LinkSample[], a: Win, b: Win, opts: CompareOpts = {}): NeighbourChange[] {
  const peers = new Map<string, { a: LinkSample[]; b: LinkSample[] }>()
  for (const l of links) {
    if (!l.peer) continue
    const inA = keep(l.ts, a, opts)
    const inB = keep(l.ts, b, opts)
    if (!inA && !inB) continue
    let e = peers.get(l.peer)
    if (!e) peers.set(l.peer, (e = { a: [], b: [] }))
    if (inA) e.a.push(l)
    if (inB) e.b.push(l)
  }
  const margins = (ls: LinkSample[], dir: 'rx_snr' | 'tx_snr') => ls.flatMap((l) => (typeof l[dir] === 'number' ? [marginDb(l[dir], l.sf)] : [])).filter((v): v is number => v !== null)
  const replies = (ls: LinkSample[]) => ls.filter((l) => l.source === 'trace').map((l) => l.ok)
  const heard = (ls: LinkSample[]) => ls.some((l) => l.ok || l.source === 'neighbours')
  const stat = { minN: opts.minN, iterations: opts.iterations, seed: opts.seed }
  return [...peers.entries()]
    .sort((x, y) => x[0].localeCompare(y[0]))
    .map(([peer, e]) => ({
      peer,
      heardA: heard(e.a),
      heardB: heard(e.b),
      rx: compareValues(margins(e.a, 'rx_snr'), margins(e.b, 'rx_snr'), stat),
      tx: compareValues(margins(e.a, 'tx_snr'), margins(e.b, 'tx_snr'), stat),
      reply: compareRates(replies(e.a), replies(e.b), stat),
      sfChanged: sfSet(e.a) !== '' && sfSet(e.b) !== '' && sfSet(e.a) !== sfSet(e.b),
    }))
}

// --- repeater figures ----------------------------------------------------------

/** Values of one column of status rows that fall in a window (and hours). */
export function windowValues(rows: Row[], key: string, w: Win, opts: CompareOpts = {}): number[] {
  return rows.filter((r) => keep(r.ts, w, opts)).flatMap((r) => (typeof r[key] === 'number' && Number.isFinite(r[key]) ? [r[key] as number] : []))
}

/** Difference of one status column (noise floor, error share, airtime) between the windows. */
export function statusDifference(rows: Row[], key: string, a: Win, b: Win, opts: CompareOpts = {}): Difference {
  return compareValues(windowValues(rows, key, a, opts), windowValues(rows, key, b, opts), { minN: opts.minN, iterations: opts.iterations, seed: opts.seed })
}

/** Neighbours heard in one window and not the other, by name key. Not a verdict. */
export function gainedLost(changes: NeighbourChange[]): { gained: string[]; lost: string[] } {
  return { gained: changes.filter((c) => !c.heardA && c.heardB).map((c) => c.peer), lost: changes.filter((c) => c.heardA && !c.heardB).map((c) => c.peer) }
}

/** Hours of day as ranges: "12:00 to 18:00", or "22:00 to 03:00" across midnight. */
export function describeHours(hours: Set<number>): string {
  if (hours.size === 0) return 'no hours'
  if (hours.size === 24) return 'all hours'
  const hh = (h: number) => `${String(h % 24).padStart(2, '0')}:00`
  const runs: string[] = []
  for (let h = 0; h < 24; h++) {
    if (!hours.has(h) || hours.has((h + 23) % 24)) continue
    let end = h
    while (hours.has((end + 1) % 24)) end++
    runs.push(`${hh(h)} to ${hh(end + 1)}`)
  }
  return runs.join(', ')
}
