// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { LEVEL_COLOR, rssiLevel, snrColor, snrLevel } from './signal'

describe('SNR colour scale', () => {
  it.each([
    [12, 'good'],
    [5, 'good'],
    [4.99, 'fair'],
    [0, 'fair'],
    [-5, 'fair'],
    [-5.01, 'poor'],
    [-20, 'poor'],
  ] as const)('snr %s dB is %s', (snr, level) => {
    expect(snrLevel(snr)).toBe(level)
  })

  it('treats missing values as unknown', () => {
    expect(snrLevel(null)).toBe('unknown')
    expect(snrLevel(undefined)).toBe('unknown')
    expect(snrLevel(Number.NaN)).toBe('unknown')
  })

  it('maps levels to emerald / amber / red', () => {
    expect(snrColor(8)).toBe(LEVEL_COLOR.good)
    expect(snrColor(0)).toBe(LEVEL_COLOR.fair)
    expect(snrColor(-9)).toBe(LEVEL_COLOR.poor)
    expect(LEVEL_COLOR.good).toBe('#34d399')
    expect(LEVEL_COLOR.fair).toBe('#fbbf24')
    expect(LEVEL_COLOR.poor).toBe('#f87171')
  })

  it('scales RSSI', () => {
    expect(rssiLevel(-80)).toBe('good')
    expect(rssiLevel(-100)).toBe('fair')
    expect(rssiLevel(-120)).toBe('poor')
  })
})
