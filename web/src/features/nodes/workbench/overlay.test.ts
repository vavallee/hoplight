// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { overlayRows, overlayBucket, shadeBetween } from './overlay'

const H = 3_600_000

describe('overlayRows', () => {
  it('puts both windows on one axis of hours since the start of each, with a median per bucket', () => {
    const a = [0, 1, 2, 3].map((i) => ({ ts: 1000 * H + i * 0.25 * H, v: i })) // 0..3 in hour 0
    const b = [{ ts: 5000 * H + 0.5 * H, v: 10 }, { ts: 5000 * H + 1.5 * H, v: 12 }]
    const rows = overlayRows(a, { from: 1000 * H, to: 1000 * H + 3 * H }, b, { from: 5000 * H, to: 5000 * H + 3 * H }, H)
    expect(rows).toEqual([
      { t: 0.5, a: 1.5, b: 10 },
      { t: 1.5, a: null, b: 12 },
    ])
  })
  it('ignores samples outside their window', () => {
    const rows = overlayRows([{ ts: 0, v: 1 }], { from: H, to: 2 * H }, [], { from: 0, to: H }, H)
    expect(rows).toEqual([])
  })
})

describe('overlayBucket', () => {
  it('uses hourly buckets for a few days and coarser for weeks, so a chart stays readable', () => {
    expect(overlayBucket(24 * H)).toBe(H)
    expect(overlayBucket(7 * 24 * H)).toBe(H)
    expect(overlayBucket(30 * 24 * H)).toBe(6 * H)
  })
})

describe('shadeBetween', () => {
  it('orders the two medians for the shaded band and says which window is higher', () => {
    expect(shadeBetween(2, 8)).toEqual({ y1: 2, y2: 8, higher: 'B' })
    expect(shadeBetween(8, 2)).toEqual({ y1: 2, y2: 8, higher: 'A' })
    expect(shadeBetween(null, 2)).toBeNull()
  })
})
