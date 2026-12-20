// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { DEFAULT_PRESET, MIN_HEAT_DAYS, brushPatch, heatRange, isDefaultRange, presetPatch, rangeParams, resolveRange } from './range'

const H = 3_600_000
const D = 24 * H
const NOW = Date.UTC(2026, 11, 20, 12, 0)

describe('resolveRange', () => {
  it('defaults to the last 7 days, live', () => {
    const r = resolveRange({ range: DEFAULT_PRESET, from: null, to: null }, NOW)
    expect(r).toMatchObject({ from: NOW - 7 * D, to: NOW, live: true, custom: false, preset: '7d' })
  })
  it('a preset sets the span', () => {
    expect(resolveRange({ range: '24h', from: null, to: null }, NOW)).toMatchObject({ from: NOW - D, to: NOW, preset: '24h', live: true })
  })
  it('from and to make a fixed custom range that is not live', () => {
    const r = resolveRange({ range: '7d', from: NOW - 3 * D, to: NOW - D }, NOW)
    expect(r).toMatchObject({ from: NOW - 3 * D, to: NOW - D, custom: true, live: false, preset: null })
  })
  it('a from alone runs to now and stays live', () => {
    expect(resolveRange({ range: '7d', from: NOW - 2 * D, to: null }, NOW)).toMatchObject({ from: NOW - 2 * D, to: NOW, custom: true, live: true })
  })
  it('a to alone looks 7 days back from it', () => {
    expect(resolveRange({ range: '7d', from: null, to: NOW - D }, NOW)).toMatchObject({ from: NOW - 8 * D, to: NOW - D, custom: true, live: false })
  })
  it('a "to" in the future is clamped to now', () => {
    expect(resolveRange({ range: '7d', from: NOW - D, to: NOW + D }, NOW).to).toBe(NOW)
  })
})

describe('patches', () => {
  it('a preset clears any custom range', () => {
    expect(presetPatch('30d')).toEqual({ range: '30d', from: null, to: null })
  })
  it('a brush becomes a custom range, ordered and whole milliseconds', () => {
    expect(brushPatch(NOW - D + 0.4, NOW - 2 * D)).toEqual({ from: NOW - 2 * D, to: NOW - D })
  })
  it('a brush narrower than one minute is ignored', () => {
    expect(brushPatch(NOW, NOW + 1000)).toBeNull()
  })
  it('the default is recognised', () => {
    expect(isDefaultRange({ range: '7d', from: null, to: null })).toBe(true)
    expect(isDefaultRange({ range: '24h', from: null, to: null })).toBe(false)
    expect(isDefaultRange({ range: '7d', from: 5, to: null })).toBe(false)
  })
})

describe('rangeParams', () => {
  it('a live preset asks for a duration so refreshes move with the clock', () => {
    expect(rangeParams(resolveRange({ range: '24h', from: null, to: null }, NOW))).toEqual({ since: '24h' })
  })
  it('a fixed range asks for from and to', () => {
    expect(rangeParams(resolveRange({ range: '7d', from: NOW - 3 * D, to: NOW - D }, NOW))).toEqual({ from: NOW - 3 * D, to: NOW - D })
  })
  it('a live custom range asks for from only', () => {
    expect(rangeParams(resolveRange({ range: '7d', from: NOW - 2 * D, to: null }, NOW))).toEqual({ from: NOW - 2 * D })
  })
})

describe('heatRange', () => {
  it('the page range when it is long enough for hour-of-day maps', () => {
    const r = resolveRange({ range: '30d', from: null, to: null }, NOW)
    expect(heatRange(r)).toEqual({ from: r.from, to: r.to, widened: false })
  })
  it('a short range is widened backwards to the minimum number of days and says so', () => {
    const r = resolveRange({ range: '24h', from: null, to: null }, NOW)
    expect(heatRange(r)).toEqual({ from: NOW - MIN_HEAT_DAYS * D, to: NOW, widened: true })
  })
  it('a custom range keeps its end', () => {
    const r = resolveRange({ range: '7d', from: NOW - 3 * H - D, to: NOW - D }, NOW)
    const h = heatRange(r)
    expect(h.to).toBe(NOW - D)
    expect(h.from).toBe(NOW - D - MIN_HEAT_DAYS * D)
    expect(h.widened).toBe(true)
  })
})
