// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { RouteHistory, RouteHistoryEntry } from '../../../../api/remoteTypes'
import type { LinkSample, Marker } from '../../../../api/types'
import { asOfLabel, clampCursor, nextTick, routeAt, rowsAsOf, stepCursor, timelineTicks } from './stateAt'

const H = 3_600_000
const D = 24 * H
const NOW = Date.UTC(2026, 11, 20, 12, 0)
const KEY = 'ab'.repeat(32)
const NB = 'cd'.repeat(32)

const entry = (o: Partial<RouteHistoryEntry> & Pick<RouteHistoryEntry, 'first_seen' | 'until'>): RouteHistoryEntry => ({
  route: 'remote', hops: 1, hash_size: 1, path: [{ hash: '11', name: 'Low Pass RPT', by: 'unique' }], last_seen: o.until ?? NOW, heard_hops: null, heard_count: 0, ...o,
})
const history: RouteHistory = {
  public_key: KEY, from: NOW - 7 * D, to: NOW, changes: 2,
  routes: [
    entry({ route: 'direct', hops: 0, path: [], first_seen: NOW - 20 * D, until: NOW - 5 * D }),
    entry({ first_seen: NOW - 5 * D, until: NOW - 2 * D }),
    entry({ path: [{ hash: '22', name: 'Tall Pine RPT', by: 'unique' }], first_seen: NOW - 2 * D, until: null }),
  ],
}

describe('routeAt', () => {
  it('finds the route stored at a time', () => {
    expect(routeAt(history, NOW - 6 * D)?.route).toBe('direct')
    expect(routeAt(history, NOW - 3 * D)?.path[0]?.name).toBe('Low Pass RPT')
    expect(routeAt(history, NOW - D)?.path[0]?.name).toBe('Tall Pine RPT')
  })
  it('a change takes effect at its first_seen, not before', () => {
    expect(routeAt(history, NOW - 5 * D - 1)?.route).toBe('direct')
    expect(routeAt(history, NOW - 5 * D)?.route).toBe('remote')
  })
  it('is null before the first recorded route and without history', () => {
    expect(routeAt(history, NOW - 30 * D)).toBeNull()
    expect(routeAt(undefined, NOW)).toBeNull()
  })
})

const sample = (ts: number, o: Partial<LinkSample> = {}): LinkSample => ({ ts, peer: NB, source: 'trace', ok: true, rx_snr: 0, tx_snr: 0, route: 'direct', via: [], from: KEY, to: NB, sf: 8, ...o })
const input = (samples: LinkSample[]) => ({ samples, stored: [], resolveKey: (p: string) => p, nameOf: () => 'Quarry Gate RPT', radioSf: 8, staleMs: 6 * H })

describe('rowsAsOf', () => {
  // SF8 decode limit is -10 dB.
  const samples = [sample(NOW - 6 * D, { rx_snr: -9, tx_snr: -9 }), sample(NOW - 2 * D, { rx_snr: 1, tx_snr: 0 })]
  it('shows the newest reading at or before the time, not later ones', () => {
    const before = rowsAsOf(input(samples), NOW - 7 * D, NOW - 4 * D)[0]!
    expect(before.rx.snr).toBe(-9)
    expect(before.rx.margin).toBe(1)
    const after = rowsAsOf(input(samples), NOW - 7 * D, NOW - D)[0]!
    expect(after.rx.snr).toBe(1)
    expect(after.rx.margin).toBe(11)
  })
  it('a neighbour not yet heard at that time has no row data', () => {
    const rows = rowsAsOf(input(samples), NOW - 7 * D, NOW - 7 * D + H)
    expect(rows.every((r) => r.neverHeard)).toBe(true)
  })
  it('marks a reading stale relative to the time, not the present', () => {
    const r = rowsAsOf(input(samples), NOW - 7 * D, NOW - 6 * D + 8 * H)[0]!
    expect(r.stale).toBe(true)
    expect(rowsAsOf(input(samples), NOW - 7 * D, NOW - 6 * D + H)[0]!.stale).toBe(false)
  })
})

const marker = (id: number, at: number, kind: Marker['kind'] = 'antenna'): Marker => ({ id, public_key: KEY, at: new Date(at).toISOString(), kind, label: 'Antenna moved 3 m higher', note: '', created_by: null }) as Marker

describe('timelineTicks', () => {
  const ticks = timelineTicks({ markers: [marker(4, NOW - 6 * D)], reboots: [NOW - 3 * D, NOW - 30 * D], history, from: NOW - 7 * D, to: NOW })
  it('lists markers, reboots and route changes inside the range, oldest first', () => {
    expect(ticks.map((t) => t.kind)).toEqual(['marker', 'route', 'reboot', 'route'])
    expect(ticks.map((t) => t.at)).toEqual([NOW - 6 * D, NOW - 5 * D, NOW - 3 * D, NOW - 2 * D])
  })
  it('names each tick in words', () => {
    expect(ticks[0]!.label).toMatch(/A4.*antenna.*Antenna moved/)
    expect(ticks[1]!.label).toMatch(/Route changed/)
    expect(ticks[2]!.label).toMatch(/Reboot/)
  })
  it('leaves out events outside the range, and the first recorded route is no change', () => {
    expect(timelineTicks({ markers: [], reboots: [], history, from: NOW - 30 * D, to: NOW }).filter((t) => t.kind === 'route')).toHaveLength(2)
  })
})

describe('moving the playhead', () => {
  const ticks = timelineTicks({ markers: [marker(4, NOW - 6 * D)], reboots: [NOW - 3 * D], history, from: NOW - 7 * D, to: NOW })
  it('nextTick goes to the next event in either direction', () => {
    expect(nextTick(ticks, NOW - 6 * D, 1)?.at).toBe(NOW - 5 * D)
    expect(nextTick(ticks, NOW - 3 * D, -1)?.at).toBe(NOW - 5 * D)
    expect(nextTick(ticks, NOW - 2 * D, 1)).toBeNull()
    expect(nextTick(ticks, NOW - 7 * D, -1)).toBeNull()
  })
  it('clampCursor keeps the playhead in the range and treats the end as live', () => {
    const r = { from: NOW - 7 * D, to: NOW }
    expect(clampCursor(NOW - 9 * D, r)).toBe(NOW - 7 * D)
    expect(clampCursor(NOW, r)).toBeNull()
    expect(clampCursor(NOW - 1000, r)).toBeNull()
    expect(clampCursor(NOW - 3 * D, r)).toBe(NOW - 3 * D)
    expect(clampCursor(null, r)).toBeNull()
  })
  it('stepCursor moves by a share of the range and reaches the end as live', () => {
    const r = { from: NOW - 7 * D, to: NOW }
    expect(stepCursor(NOW - 3 * D, r, -1, 0.01)).toBe(NOW - 3 * D - 0.01 * 7 * D)
    expect(stepCursor(null, r, -1, 0.01)).toBe(NOW - 0.01 * 7 * D)
    expect(stepCursor(NOW - 100, r, 1, 0.01)).toBeNull()
    expect(stepCursor(NOW - 7 * D, r, -1, 0.01)).toBe(NOW - 7 * D)
  })
})

describe('asOfLabel', () => {
  it('says "as of" with the time', () => {
    expect(asOfLabel(NOW - 3 * D)).toMatch(/^as of /)
  })
})
