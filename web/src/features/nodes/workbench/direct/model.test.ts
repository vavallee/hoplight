// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { LinkSample, Neighbor, TraceRecord } from '../../../../api/types'
import { DEFAULT_SORT, SORT_KEYS, boxStats, buildDirectRows, gaugeBar, parseSort, selfMargins, sortDirLabel, sortRows, sparkSeries, tracesToPeer, type BuildInput } from './model'

const H = 3_600_000
const NOW = 1_000 * H
const A = 'aa'.repeat(32)
const B = 'bb'.repeat(32)
const C = 'cc'.repeat(32)

const s = (o: Partial<LinkSample>): LinkSample => ({ ts: NOW - H, peer: A, source: 'trace', ok: true, route: 'direct', via: [], from: '', to: '', sf: 7, ...o })
const input = (samples: LinkSample[], stored: Neighbor[] = [], extra: Partial<BuildInput> = {}): BuildInput => ({
  samples,
  stored,
  resolveKey: (p) => (p.length >= 64 ? p : p === 'aa' ? A : p === 'bb' ? B : p),
  nameOf: (k) => ({ [A]: 'Alder', [B]: 'Birch', [C]: 'Cedar' })[k] ?? k.slice(0, 4),
  radioSf: 7,
  from: NOW - 168 * H,
  to: NOW,
  now: NOW,
  staleMs: 6 * H,
  ...extra,
})

describe('gaugeBar', () => {
  it('draws a positive margin on a common 20 dB scale', () => {
    expect(gaugeBar(10, 100)).toEqual({ kind: 'positive', len: 50, clipped: false })
    expect(gaugeBar(20, 100)).toEqual({ kind: 'positive', len: 100, clipped: false })
  })
  it('clips beyond the scale and says so', () => {
    expect(gaugeBar(35, 100)).toEqual({ kind: 'positive', len: 100, clipped: true })
  })
  it('gives a margin of zero a visible sliver, not no bar', () => {
    const b = gaugeBar(0, 100)
    expect(b.kind).toBe('positive')
    expect(b.kind === 'positive' && b.len).toBeGreaterThan(0)
  })
  it('draws a negative margin as a stub, capped at a quarter of the half', () => {
    expect(gaugeBar(-4, 100)).toEqual({ kind: 'negative', len: 20, clipped: false })
    expect(gaugeBar(-30, 100)).toEqual({ kind: 'negative', len: 25, clipped: true })
  })
  it('never turns a missing margin into zero', () => {
    expect(gaugeBar(null, 100)).toEqual({ kind: 'none' })
    expect(gaugeBar(undefined, 100)).toEqual({ kind: 'none' })
    expect(gaugeBar(NaN, 100)).toEqual({ kind: 'none' })
  })
})

describe('boxStats', () => {
  it('returns quartiles and 5 to 95 % whiskers', () => {
    const v = Array.from({ length: 21 }, (_, i) => i) // 0..20
    const b = boxStats(v)
    expect(b).toMatchObject({ n: 21, median: 10, q1: 5, q3: 15, p5: 1, p95: 19, min: 0, max: 20, points: false })
  })
  it('lists points when fewer than five', () => {
    expect(boxStats([3, 1, 2])).toMatchObject({ n: 3, points: true, values: [1, 2, 3] })
  })
  it('is null for no values', () => {
    expect(boxStats([])).toBeNull()
  })
})

describe('buildDirectRows', () => {
  it('merges neighbour-table and trace readings per side, with source and age', () => {
    const rows = buildDirectRows(
      input([
        s({ source: 'neighbours', rx_snr: 4, ts: NOW - 2 * H }),
        s({ source: 'trace', rx_snr: 1, tx_snr: -3, ts: NOW - H }),
        s({ source: 'trace', rx_snr: 9, ts: NOW - 5 * H }),
      ]),
    )
    expect(rows).toHaveLength(1)
    const r = rows[0]!
    expect(r.key).toBe(A)
    expect(r.name).toBe('Alder')
    expect(r.rx).toMatchObject({ snr: 1, source: 'trace', ts: NOW - H, margin: 8.5, band: 'thin' })
    expect(r.tx).toMatchObject({ snr: -3, source: 'trace', margin: 4.5, band: 'thin' })
    expect(r.sent).toBe(2)
    expect(r.ok).toBe(2)
    expect(r.replyRate).toBe(1)
  })
  it('leaves a missing side as no reading, not zero', () => {
    const r = buildDirectRows(input([s({ source: 'neighbours', rx_snr: 2 })]))[0]!
    expect(r.tx).toMatchObject({ snr: null, margin: null, band: 'none', source: null, ts: null })
    expect(r.weakest).toBe(r.rx.margin)
    expect(r.sent).toBe(0)
    expect(r.replyRate).toBeNull()
  })
  it('counts a failed trace as sent but not answered', () => {
    const r = buildDirectRows(input([s({ ok: true, rx_snr: 0, tx_snr: 0 }), s({ ok: false, ts: NOW - 2 * H })]))[0]!
    expect([r.sent, r.ok, r.replyRate]).toEqual([2, 1, 0.5])
  })
  it('uses the sample spreading factor, else the radio one, for the limit', () => {
    const rows = buildDirectRows(input([s({ rx_snr: -10, sf: 9 }), s({ peer: B, rx_snr: -10, sf: null })], [], { radioSf: 10 }))
    const a = rows.find((r) => r.key === A)!
    const b = rows.find((r) => r.key === B)!
    expect(a.rx.margin).toBe(2.5) // SF9 limit -12.5
    expect(b.rx.margin).toBe(5) // SF10 limit -15
    expect(a.limitDb).toBe(-12.5)
  })
  it('has no margin when neither the sample nor the radio gives a spreading factor', () => {
    const r = buildDirectRows(input([s({ rx_snr: 1, sf: null })], [], { radioSf: null }))[0]!
    expect(r.rx).toMatchObject({ snr: 1, margin: null, band: 'none' })
  })
  it('ignores remote samples and the companion', () => {
    const rows = buildDirectRows(input([s({ route: 'remote', via: ['aa'], rx_snr: 1 }), s({ peer: '', rx_snr: 1 })]))
    expect(rows).toHaveLength(0)
  })
  it('folds a hash prefix and a full key into one row', () => {
    const rows = buildDirectRows(input([s({ peer: 'aa', rx_snr: 1 }), s({ peer: A, tx_snr: 2, ts: NOW - 2 * H })]))
    expect(rows).toHaveLength(1)
  })
  it('takes the stored neighbour table as a repeater-hears reading without double counting', () => {
    const stored: Neighbor[] = [{ repeater_key: 'r', neighbor: A, snr: 3, heard_secs_ago: 60, ts: NOW - 2 * H, sf: 7 }]
    const dup = buildDirectRows(input([s({ source: 'neighbours', rx_snr: 3, ts: NOW - 2 * H })], stored))[0]!
    expect(dup.samples).toHaveLength(1)
    const only = buildDirectRows(input([], stored))[0]!
    expect(only.rx).toMatchObject({ snr: 3, source: 'neighbours' })
  })
  it('marks a known neighbour with no reading in range as never heard', () => {
    const stored: Neighbor[] = [{ repeater_key: 'r', neighbor: C, snr: 3, heard_secs_ago: 1, ts: NOW - 400 * H, sf: 7 }]
    const r = buildDirectRows(input([], stored))[0]!
    expect(r.neverHeard).toBe(true)
    expect(r.weakest).toBeNull()
    expect(r.rx.band).toBe('none')
  })
  it('flags a row stale when its newest reading is older than the limit', () => {
    const rows = buildDirectRows(input([s({ rx_snr: 1, ts: NOW - 7 * H }), s({ peer: B, rx_snr: 1, ts: NOW - 5 * H })]))
    expect(rows.find((r) => r.key === A)!.stale).toBe(true)
    expect(rows.find((r) => r.key === B)!.stale).toBe(false)
  })
  it('flags one side a band or more worse than the other', () => {
    const r = buildDirectRows(input([s({ rx_snr: 10, tx_snr: -6 })]))[0]!
    expect(r.oneSided).toBe(true)
    const q = buildDirectRows(input([s({ rx_snr: 1, tx_snr: 0 })]))[0]!
    expect(q.oneSided).toBe(false)
  })
})

describe('sortRows', () => {
  const rows = buildDirectRows(
    input(
      [
        s({ peer: A, rx_snr: 5, tx_snr: -4, ts: NOW - 3 * H }), // margins 12.5, 3.5 -> weakest 3.5
        s({ peer: B, rx_snr: -6, ts: NOW - H }), // 1.5
        s({ peer: A, ok: false, ts: NOW - 4 * H }),
      ],
      [{ repeater_key: 'r', neighbor: C, snr: 3, heard_secs_ago: 1, ts: NOW - 400 * H, sf: 7 }],
    ),
  )
  const keys = (key: Parameters<typeof sortRows>[1]['key'], dir: 'asc' | 'desc') => sortRows(rows, { key, dir }).map((r) => r.key)
  // Fixture: Alder margin 3.5 (rx 12.5, tx 3.5), 3 h old, 2 traces; Birch margin 1.5 (rx 1.5, no tx), 1 h old, 1 trace; Cedar has no reading in range.
  it('margin: weakest first when ascending, strongest first when descending', () => {
    expect(keys('margin', 'asc')).toEqual([B, A, C])
    expect(keys('margin', 'desc')).toEqual([A, B, C])
  })
  it('rx and tx order by that side alone', () => {
    expect(keys('rx', 'asc')).toEqual([B, A, C])
    expect(keys('rx', 'desc')).toEqual([A, B, C])
    expect(keys('tx', 'asc')).toEqual([A, B, C]) // only Alder has a tx reading; the rest keep name order
  })
  it('rows with no value for the key come last in both directions', () => {
    expect(keys('tx', 'desc')).toEqual([A, B, C])
    for (const key of ['margin', 'rx', 'age', 'replies'] as const) {
      expect(keys(key, 'asc').at(-1)).toBe(C)
      expect(keys(key, 'desc').at(-1)).toBe(C)
    }
  })
  it('age: newest first when descending, oldest first when ascending', () => {
    expect(keys('age', 'desc')).toEqual([B, A, C])
    expect(keys('age', 'asc')).toEqual([A, B, C])
  })
  it('replies: lowest first when ascending', () => {
    expect(keys('replies', 'asc')).toEqual([A, B, C])
    expect(keys('replies', 'desc')).toEqual([B, A, C])
  })
  it('traces: by how many were sent', () => {
    expect(keys('traces', 'desc')).toEqual([A, B, C])
    expect(keys('traces', 'asc')).toEqual([C, B, A])
  })
  it('name: A to Z and Z to A', () => {
    expect(sortRows(rows, { key: 'name', dir: 'asc' }).map((r) => r.name)).toEqual(['Alder', 'Birch', 'Cedar'])
    expect(sortRows(rows, { key: 'name', dir: 'desc' }).map((r) => r.name)).toEqual(['Cedar', 'Birch', 'Alder'])
  })
  it('has a label for every key and direction, worded for what it sorts', () => {
    for (const k of SORT_KEYS) for (const d of ['asc', 'desc'] as const) expect(sortDirLabel(k, d).length).toBeGreaterThan(0)
    expect(sortDirLabel('margin', 'asc')).toBe('Weakest first')
    expect(sortDirLabel('age', 'desc')).toBe('Newest first')
    expect(sortDirLabel('name', 'desc')).toBe('Z to A')
  })
  it('does not mutate its input', () => {
    const before = rows.map((r) => r.key)
    sortRows(rows, { key: 'name', dir: 'asc' })
    expect(rows.map((r) => r.key)).toEqual(before)
  })
})

describe('parseSort', () => {
  it('defaults to the weakest margin first', () => {
    expect(DEFAULT_SORT).toEqual({ key: 'margin', dir: 'asc' })
    expect(parseSort(null, null, null)).toEqual(DEFAULT_SORT)
  })
  it('the URL wins over the remembered choice', () => {
    expect(parseSort('name', 'desc', 'age:asc')).toEqual({ key: 'name', dir: 'desc' })
  })
  it('a key alone takes that key\'s natural direction', () => {
    expect(parseSort('age', null, null)).toEqual({ key: 'age', dir: 'desc' })
  })
  it('uses the remembered choice when the URL has none', () => {
    expect(parseSort(null, null, 'replies:desc')).toEqual({ key: 'replies', dir: 'desc' })
  })
  it('ignores invalid values', () => {
    expect(parseSort('nope', 'sideways', 'also:bad')).toEqual(DEFAULT_SORT)
    expect(parseSort('name', 'sideways', null)).toEqual({ key: 'name', dir: 'asc' })
  })
})

describe('sparkSeries', () => {
  it('gives the weaker direction margin per bucket, median within a bucket', () => {
    const smp = [s({ rx_snr: 0, tx_snr: -4, ts: NOW - 10 * H }), s({ rx_snr: 2, ts: NOW - 10 * H + 1000 }), s({ rx_snr: 4, ts: NOW - H })]
    const pts = sparkSeries(smp, NOW - 12 * H, NOW, 6, 7)
    expect(pts).toHaveLength(2)
    expect(pts[0]!.v).toBe(6.5) // median of weaker margins 3.5 and 9.5
    expect(pts[1]!.v).toBe(11.5)
  })
  it('skips samples with no reading', () => {
    expect(sparkSeries([s({ ok: false })], NOW - 12 * H, NOW, 6, 7)).toEqual([])
  })
})

describe('tracesToPeer', () => {
  const tr = (o: Partial<TraceRecord>): TraceRecord => ({ id: 1, ts: 1, user_id: null, run_id: null, hash_size: 1, path: [], ok: true, snrs: null, duration_ms: null, error: '', target: '', route: 'unknown', via: [], sf: 7, ...o })
  it('matches by recorded target, in either prefix direction, newest first', () => {
    const out = tracesToPeer([tr({ id: 1, ts: 1, target: 'aa' }), tr({ id: 2, ts: 3, target: A }), tr({ id: 3, ts: 2, target: 'bb' })], A)
    expect(out.map((t) => t.id)).toEqual([2, 1])
  })
  it('matches an old trace without a target by its R > X > R path', () => {
    const out = tracesToPeer([tr({ id: 1, path: ['11', 'aa', '11'] }), tr({ id: 2, path: ['11', 'bb', '11'] }), tr({ id: 3, path: ['11', 'aa'] })], A)
    expect(out.map((t) => t.id)).toEqual([1])
  })
  it('skips remote traces', () => {
    expect(tracesToPeer([tr({ target: A, route: 'remote', via: ['22'] })], A)).toEqual([])
  })
})

describe('selfMargins', () => {
  it('takes the newest direct reading of my radio link, each side separately', () => {
    const m = selfMargins([s({ peer: '', rx_snr: 3, tx_snr: 1, ts: NOW - 5 * H }), s({ peer: '', tx_snr: 4, ts: NOW - H }), s({ peer: A, rx_snr: 20 }), s({ peer: '', route: 'remote', rx_snr: 20 })], 7)
    expect(m).toEqual({ rx: 10.5, tx: 11.5 })
  })
  it('is null per side when nothing was measured', () => {
    expect(selfMargins([], 7)).toEqual({ rx: null, tx: null })
  })
})
