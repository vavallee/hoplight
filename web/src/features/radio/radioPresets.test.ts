// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { BANDWIDTHS_HZ, FREQ_KHZ_MAX, FREQ_KHZ_MIN, RADIO_PRESETS, presetLabel } from './radioPresets'

describe('radio presets', () => {
  it.each(RADIO_PRESETS.map((p) => [p.id, p] as const))('%s is within what the radio accepts', (_id, p) => {
    expect(p.freq_khz).toBeGreaterThanOrEqual(FREQ_KHZ_MIN)
    expect(p.freq_khz).toBeLessThanOrEqual(FREQ_KHZ_MAX)
    expect(Number.isInteger(p.freq_khz)).toBe(true)
    expect(BANDWIDTHS_HZ).toContain(p.bandwidth_hz)
    expect(p.sf).toBeGreaterThanOrEqual(5)
    expect(p.sf).toBeLessThanOrEqual(12)
    expect([5, 6, 7, 8]).toContain(p.cr)
  })

  it('has unique ids and no two presets with the same radio settings', () => {
    const settings = RADIO_PRESETS.map((p) => [p.freq_khz, p.bandwidth_hz, p.sf, p.cr].join('/'))
    expect(new Set(RADIO_PRESETS.map((p) => p.id)).size).toBe(RADIO_PRESETS.length)
    expect(new Set(settings).size).toBe(RADIO_PRESETS.length)
  })

  it('labels a preset with its own numbers', () => {
    const eu = RADIO_PRESETS.find((p) => p.id === 'eu-narrow')!
    expect(presetLabel(eu)).toBe('EU/UK, Switzerland Narrow (869.618 MHz, 62.5 kHz, SF8, CR8)')
  })
})
