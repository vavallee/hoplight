// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { HopSegment, ReachedNode, RouteHistory, RouteHistoryEntry } from '../../../api/remoteTypes'
import type { PathHop } from '../../../api/types'
import { chainLabel, hopSeries, historyBand, reachedText, segmentTitle } from './remoteModel'

const DAY = 86_400_000
const NOW = 1_800_000_000_000
const hop = (hash: string, name?: string, extra: Partial<PathHop> = {}): PathHop => ({ hash, key: name ? hash.repeat(32).slice(0, 64) : undefined, name, by: name ? 'unique' : 'unknown', ...extra })
const entry = (over: Partial<RouteHistoryEntry>): RouteHistoryEntry => ({ route: 'remote', hops: 2, hash_size: 1, path: [hop('a1', 'Low Pass RPT'), hop('b2', 'Tall Pine RPT')], first_seen: NOW - 10 * DAY, last_seen: NOW, until: null, heard_hops: 2, heard_count: 5, ...over })
const history = (routes: RouteHistoryEntry[]): RouteHistory => ({ public_key: 'c0'.repeat(32), from: 0, to: 0, changes: Math.max(0, routes.length - 1), routes })

describe('chainLabel', () => {
  it('names the relays in order', () => expect(chainLabel(entry({}))).toBe('Low Pass RPT → Tall Pine RPT'))
  it('says direct for zero relays and flood for no stored route', () => {
    expect(chainLabel(entry({ route: 'direct', hops: 0, path: [] }))).toBe('Direct, no relay')
    expect(chainLabel(entry({ route: 'unknown', hops: -1, path: [] }))).toBe('No stored route (flood)')
  })
  it('shows a hash for a relay it cannot name, and marks an ambiguous one', () => {
    expect(chainLabel(entry({ path: [hop('a1'), hop('b2', 'Tall Pine RPT', { candidates: [{ key: 'x', name: 'x' }, { key: 'y', name: 'y' }] })] }))).toBe('a1 → Tall Pine RPT?')
  })
})

describe('historyBand', () => {
  const from = NOW - 7 * DAY
  const to = NOW
  it('lays periods along the range, clips the one that began before it and counts the change', () => {
    const b = historyBand(history([entry({ first_seen: NOW - 12 * DAY, until: NOW - 4 * DAY, path: [hop('a1', 'Low Pass RPT'), hop('d4', 'Dune Top RPT')], last_seen: NOW - 4 * DAY }), entry({ first_seen: NOW - 4 * DAY, until: null })]), from, to)
    expect(b.periods).toHaveLength(2)
    expect(b.periods[0].x0).toBe(0)
    expect(b.periods[0].x1).toBeCloseTo(3 / 7)
    expect(b.periods[1].x0).toBeCloseTo(3 / 7)
    expect(b.periods[1].x1).toBe(1)
    expect(b.periods.map((p) => p.letter)).toEqual(['A', 'B'])
    expect(b.periods[0].beganBefore).toBe(true)
    expect(b.periods[1].current).toBe(true)
    expect(b.changes).toBe(1)
    expect(b.marks).toHaveLength(1)
    expect(b.marks[0].at).toBe(NOW - 4 * DAY)
    expect(b.marks[0].x).toBeCloseTo(3 / 7)
  })
  it('gives a chain that comes back the same letter', () => {
    const a = entry({ first_seen: NOW - 6 * DAY, until: NOW - 4 * DAY })
    const b = entry({ first_seen: NOW - 4 * DAY, until: NOW - 2 * DAY, path: [hop('a1', 'Low Pass RPT')], hops: 1 })
    const c = entry({ first_seen: NOW - 2 * DAY, until: null })
    expect(historyBand(history([a, b, c]), from, to).periods.map((p) => p.letter)).toEqual(['A', 'B', 'A'])
    expect(historyBand(history([a, b, c]), from, to).changes).toBe(2)
  })
  it('no route has been recorded: no periods, no changes', () => {
    const b = historyBand(history([]), from, to)
    expect(b.periods).toEqual([])
    expect(b.changes).toBe(0)
  })
  it('counts only changes whose time falls inside the range', () => {
    // The change at -4 d is inside a range that starts at -3 d? No: it is before it.
    const b = historyBand(history([entry({ first_seen: NOW - 9 * DAY, until: NOW - 4 * DAY }), entry({ first_seen: NOW - 4 * DAY, until: null })]), NOW - 3 * DAY, to)
    expect(b.periods).toHaveLength(1)
    expect(b.changes).toBe(0)
    expect(b.marks).toEqual([])
  })
})

describe('hopSeries', () => {
  const seg = (index: number, samples: [number, number | null, number | null, number | null][]): HopSegment => ({
    index,
    from: { role: index === 0 ? 'companion' : 'relay', name: index === 0 ? undefined : 'Low Pass RPT', ambiguous: false },
    to: { role: 'relay', name: index === 0 ? 'Low Pass RPT' : 'Tall Pine RPT', ambiguous: false },
    samples: samples.map(([ts, fwd_snr, rev_snr, sf]) => ({ ts, trace_id: ts, fwd_snr, rev_snr, source: 'trace' as const, sf })),
  })
  it('one panel per segment on one common scale that includes the decode limit', () => {
    const s = hopSeries([seg(0, [[NOW - DAY, 4, 3, 7], [NOW - 2 * DAY, 5, null, 7]]), seg(1, [[NOW - DAY, -3, -4, 7]])], { from: NOW - 7 * DAY, to: NOW, limitDb: -7.5, sf: 7 })
    expect(s.panels).toHaveLength(2)
    expect(s.yMin).toBeLessThanOrEqual(-7.5 - 1)
    expect(s.yMax).toBeGreaterThanOrEqual(5 + 1)
    expect(s.panels[0].points.map((p) => p.ts)).toEqual([NOW - 2 * DAY, NOW - DAY])
    expect(s.panels[0].points[1].fwdMargin).toBeCloseTo(11.5)
    expect(s.panels[0].latest.fwd?.snr).toBe(4)
    expect(s.panels[0].latest.rev?.snr).toBe(3)
    expect(s.panels[1].latest.fwd?.margin).toBeCloseTo(4.5)
    expect(s.panels[0].title).toBe('My radio → Low Pass RPT')
  })
  it('a segment no trace covered has no points and no latest reading', () => {
    const s = hopSeries([seg(0, [])], { from: NOW - DAY, to: NOW, limitDb: null, sf: null })
    expect(s.panels[0].points).toEqual([])
    expect(s.panels[0].latest).toEqual({ fwd: null, rev: null })
    expect(s.limitDb).toBeNull()
    expect(Number.isFinite(s.yMin) && Number.isFinite(s.yMax) && s.yMax > s.yMin).toBe(true)
  })
  it('drops samples outside the range and takes each sample\'s own spreading factor for its margin', () => {
    const s = hopSeries([seg(0, [[NOW - 20 * DAY, 4, 3, 7], [NOW - DAY, 0, 0, 8]])], { from: NOW - 7 * DAY, to: NOW, limitDb: -7.5, sf: 7 })
    expect(s.panels[0].points).toHaveLength(1)
    expect(s.panels[0].points[0].fwdMargin).toBeCloseTo(10) // SF8 limit is -10
  })
})

describe('segmentTitle', () => {
  it('names the ends, my radio first', () => {
    expect(segmentTitle({ role: 'companion', ambiguous: false }, { role: 'relay', name: 'Low Pass RPT', ambiguous: false })).toBe('My radio → Low Pass RPT')
    expect(segmentTitle({ role: 'relay', hash: 'a1', ambiguous: true }, { role: 'repeater', name: 'Cedar Gap RPT', ambiguous: false })).toBe('a1? → Cedar Gap RPT')
  })
})

describe('reachedText', () => {
  const node = (via: ReachedNode['via']): ReachedNode => ({ key: 'd4'.repeat(32), name: 'Dune Top RPT', type: 2, last_seen: NOW, count: 3, ambiguous: false, via })
  it('says where this repeater sits and from which end it counts', () => {
    expect(reachedText(node([{ evidence: 'out_path', position: 2, of: 3, count: 1, last_seen: NOW, ambiguous: false }]))).toBe('relay 2 of 3 on my radio\'s stored route to it')
    expect(reachedText(node([{ evidence: 'advert', position: 1, of: 2, count: 3, last_seen: NOW, ambiguous: false }]))).toBe('relay 1 of 2 in its adverts, heard 3 times')
    expect(reachedText(node([{ evidence: 'advert', position: 1, of: 1, count: 1, last_seen: NOW, ambiguous: false }]))).toBe('the only relay in its advert, heard once')
  })
  it('flags an ambiguous hash in words', () => {
    expect(reachedText(node([{ evidence: 'out_path', position: 1, of: 1, count: 1, last_seen: NOW, ambiguous: true }]))).toMatch(/hash also fits another repeater/)
  })
})
