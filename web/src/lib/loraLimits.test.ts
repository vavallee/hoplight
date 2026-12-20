// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { DECODE_LIMITS, decodeLimit, marginDb } from './loraLimits'

describe('decodeLimit', () => {
  it('returns the demodulator SNR limit for SF5 to SF12', () => {
    expect([5, 6, 7, 8, 9, 10, 11, 12].map(decodeLimit)).toEqual([-2.5, -5, -7.5, -10, -12.5, -15, -17.5, -20])
  })
  it.each([undefined, null, 0, 4, 13, 7.5, NaN])('is null for %s', (sf) => {
    expect(decodeLimit(sf)).toBeNull()
  })
  it('lists the table in spreading factor order', () => {
    expect(DECODE_LIMITS.map((l) => l.sf)).toEqual([5, 6, 7, 8, 9, 10, 11, 12])
  })
})

describe('marginDb', () => {
  it('is SNR minus the limit', () => {
    expect(marginDb(-2, 7)).toBe(5.5)
    expect(marginDb(-12, 8)).toBe(-2)
    expect(marginDb(-20, 12)).toBe(0)
  })
  it('is null without a usable SNR or spreading factor', () => {
    expect(marginDb(null, 7)).toBeNull()
    expect(marginDb(undefined, 7)).toBeNull()
    expect(marginDb(NaN, 7)).toBeNull()
    expect(marginDb(3, 13)).toBeNull()
    expect(marginDb(3, undefined)).toBeNull()
  })
})
