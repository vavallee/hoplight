// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { Packet } from '../../api/types'
import { groupByHash, matchesFilters, NO_FILTERS } from './grouping'

const packet = (over: Partial<Packet>) =>
  ({ hash: 'H', received_at: 1, snr: 3, resolved: [{ hash: 'aa', key: 'aa11', name: 'Hill', by: 'unique' }], ...over }) as Packet

describe('matchesFilters', () => {
  it('filters on node, hops and signal', () => {
    const p = packet({})
    expect(matchesFilters(p, { ...NO_FILTERS, node: 'hil' })).toBe(true)
    expect(matchesFilters(p, { ...NO_FILTERS, node: 'aa1' })).toBe(true)
    expect(matchesFilters(p, { ...NO_FILTERS, node: 'zz' })).toBe(false)
    expect(matchesFilters(p, { ...NO_FILTERS, minHops: '2' })).toBe(false)
    expect(matchesFilters(p, { ...NO_FILTERS, maxHops: '0' })).toBe(false)
    expect(matchesFilters(p, { ...NO_FILTERS, minSnr: '5' })).toBe(false)
    expect(matchesFilters(packet({ origin: 'bb22' }), { ...NO_FILTERS, node: 'ridge' }, 'Ridge')).toBe(true)
  })
})

describe('groupByHash', () => {
  it('keeps one group per hash and finds the first copy', () => {
    const g = groupByHash([packet({ received_at: 9 }), packet({ hash: 'X' }), packet({ received_at: 2 })])
    expect(g.map((x) => [x.hash, x.copies.length, x.first.received_at])).toEqual([
      ['H', 2, 2],
      ['X', 1, 1],
    ])
  })
})
