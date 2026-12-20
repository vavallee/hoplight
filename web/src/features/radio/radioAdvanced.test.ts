// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { advancedDiff, advancedErrors, advancedFormFrom, formatRanges, repeatFreqError } from './radioAdvanced'

const ranges = [
  { low_khz: 902000, high_khz: 928000 },
  { low_khz: 869495, high_khz: 869495 },
]

describe('allowed repeat frequencies', () => {
  it('formats ranges in MHz, a single point once', () => {
    expect(formatRanges(ranges)).toBe('902.000-928.000, 869.495 MHz')
  })
  it('flags a frequency outside every range, bounds included', () => {
    expect(repeatFreqError(ranges, '433.000', true)).toMatch(/433\.000 MHz/)
    expect(repeatFreqError(ranges, '910.525', true)).toBeUndefined()
    expect(repeatFreqError(ranges, '928.000', true)).toBeUndefined()
    expect(repeatFreqError(ranges, '869.495', true)).toBeUndefined()
    expect(repeatFreqError(ranges, '869.496', true)).toMatch(/869\.496 MHz/)
  })
  it('does not apply when repeat is off, the list is unknown or empty', () => {
    expect(repeatFreqError(ranges, '433.000', false)).toBeUndefined()
    expect(repeatFreqError(undefined, '433.000', true)).toBeUndefined()
    expect(repeatFreqError([], '433.000', true)).toBeUndefined()
  })
})

describe('advanced settings form', () => {
  const base = advancedFormFrom({ tuning: { rx_delay_base: 0, airtime_factor: 1 }, autoadd: { config: 0x06, max_hops: 3 }, default_flood_scope: '#pine' })!

  it('is built from the radio values and is clean when untouched', () => {
    expect(base).toEqual({ rx_delay_base: '0', airtime_factor: '1', autoadd_config: 6, autoadd_max_hops: '3', default_flood_scope: '#pine' })
    expect(advancedDiff(base, { ...base })).toEqual({})
    expect(advancedErrors(base)).toEqual({})
  })
  it('is null when the radio reported nothing', () => {
    expect(advancedFormFrom(undefined)).toBeNull()
    expect(advancedFormFrom({})).toBeNull()
  })
  it('sends only changed fields, numbers as numbers', () => {
    expect(advancedDiff(base, { ...base, airtime_factor: '2.5', autoadd_config: 0x1f, default_flood_scope: ' ' })).toEqual({
      airtime_factor: 2.5,
      autoadd_config: 0x1f,
      default_flood_scope: '',
    })
    expect(advancedDiff(base, { ...base, rx_delay_base: '0.0', autoadd_max_hops: '3' })).toEqual({})
  })
  it('refuses a whitespace-only scope instead of clearing it', () => {
    expect(advancedErrors({ ...base, default_flood_scope: '  ' }).default_flood_scope).toBeDefined()
    expect(advancedErrors({ ...base, default_flood_scope: '' }).default_flood_scope).toBeUndefined()
  })
  it('reports out of range values', () => {
    expect(Object.keys(advancedErrors({ ...base, rx_delay_base: '-1', airtime_factor: 'x', autoadd_max_hops: '65', default_flood_scope: 'a'.repeat(31) })).sort()).toEqual([
      'airtime_factor',
      'autoadd_max_hops',
      'default_flood_scope',
      'rx_delay_base',
    ])
    expect(advancedErrors({ ...base, autoadd_max_hops: '1.5' }).autoadd_max_hops).toBeDefined()
    expect(advancedErrors({ ...base, autoadd_max_hops: '' }).autoadd_max_hops).toBeDefined()
  })
})
