// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { marginBand, marginLevel, MARGIN_WORD } from '../../../lib/signal'
import { segmentBand, weakerSide } from './routeMath'

describe('margin bands', () => {
  it('has exact edges at 0, 3 and 10 dB', () => {
    expect(marginBand(10)).toBe('solid')
    expect(marginBand(9.9)).toBe('thin')
    expect(marginBand(3)).toBe('thin')
    expect(marginBand(2.9)).toBe('marginal')
    expect(marginBand(0)).toBe('marginal')
    expect(marginBand(-0.1)).toBe('below')
    expect(marginBand(-20)).toBe('below')
  })
  it('treats a missing margin as no reading, never as zero', () => {
    expect(marginBand(null)).toBe('none')
    expect(marginBand(undefined)).toBe('none')
    expect(marginBand(Number.NaN)).toBe('none')
    expect(marginLevel(null)).toBe('unknown')
  })
  it('maps bands to the existing signal levels and carries a word for each', () => {
    expect(marginLevel(12)).toBe('good')
    expect(marginLevel(5)).toBe('fair')
    expect(marginLevel(1)).toBe('poor')
    expect(marginLevel(-1)).toBe('poor')
    expect(MARGIN_WORD).toEqual({ solid: 'solid', thin: 'thin', marginal: 'marginal', below: 'below limit', none: 'no reading' })
  })
})

describe('weakerSide / segmentBand', () => {
  it('returns the smaller known margin', () => {
    expect(weakerSide(13.4, 15.1)).toBe(13.4)
    expect(weakerSide(15, 2)).toBe(2)
  })
  it('uses the one known side and null when neither is known', () => {
    expect(weakerSide(null, 4)).toBe(4)
    expect(weakerSide(4, null)).toBe(4)
    expect(weakerSide(null, null)).toBeNull()
  })
  it('bands a segment by its weaker direction', () => {
    expect(segmentBand(15, 2)).toBe('marginal')
    expect(segmentBand(null, null)).toBe('none')
  })
})
