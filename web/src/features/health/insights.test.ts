// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { HeardNode, Packet } from '../../api/types'
import { echoRows, niceRange, polar, sectorRanges } from './insights'

const copy = (id: number, at: number, path: string) => ({ id, received_at: at, path, snr: 1 }) as Packet

describe('echoRows', () => {
  it('groups copies by path in order of arrival', () => {
    const { rows, span } = echoRows([copy(3, 1900, 'aa'), copy(1, 1000, ''), copy(2, 1200, 'aa')])
    expect(rows.map((r) => r.path)).toEqual(['', 'aa'])
    expect(rows[1]!.copies.map((c) => c.after)).toEqual([200, 900])
    expect(span).toBe(900)
  })
  it('keeps a usable axis when the copies arrive together', () => {
    expect(echoRows([copy(1, 5, ''), copy(2, 5, 'aa')]).span).toBe(100)
  })
})

describe('antenna pattern', () => {
  it('keeps the farthest node per sector', () => {
    const n = (bearing: number, km: number) => ({ bearing, km }) as HeardNode
    const r = sectorRanges([n(1, 2), n(29, 7), n(359, 3)])
    expect(r[0]).toBe(7)
    expect(r[11]).toBe(3)
    expect(r[1]).toBe(0)
  })
  it('rounds the outer ring up', () => {
    expect([0.4, 4, 11, 31, 70].map(niceRange)).toEqual([1, 5, 20, 50, 100])
  })
  it('puts north up and east right', () => {
    expect(polar(0, 0, 10, 0)[1]).toBeCloseTo(-10)
    expect(polar(0, 0, 10, 90)[0]).toBeCloseTo(10)
  })
})
