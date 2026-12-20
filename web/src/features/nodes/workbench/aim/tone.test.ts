// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { afterEach, describe, expect, it, vi } from 'vitest'
import { TONE_HIGH_HZ, TONE_LOW_HZ, TONE_NONE_HZ, Tone, toneHz } from './tone'

describe('toneHz', () => {
  it('rises with the margin and stays inside the range', () => {
    let last = 0
    for (const m of [-20, -5, 0, 3, 10, 18, 25, 40]) {
      const f = toneHz(m)
      expect(f).toBeGreaterThanOrEqual(last)
      expect(f).toBeGreaterThanOrEqual(TONE_LOW_HZ)
      expect(f).toBeLessThanOrEqual(TONE_HIGH_HZ)
      last = f
    }
    expect(toneHz(-5)).toBe(TONE_LOW_HZ)
    expect(toneHz(25)).toBe(TONE_HIGH_HZ)
    expect(toneHz(10)).toBeGreaterThan(toneHz(3))
  })
  it('a missing margin has its own low pitch below the range', () => {
    expect(toneHz(null)).toBe(TONE_NONE_HZ)
    expect(TONE_NONE_HZ).toBeLessThan(TONE_LOW_HZ)
  })
})

describe('Tone', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('creates no audio context until it is turned on, and beeps nothing while off', () => {
    const ctor = vi.fn()
    vi.stubGlobal('AudioContext', ctor)
    const t = new Tone()
    t.beep(10)
    expect(ctor).not.toHaveBeenCalled()
    expect(t.on).toBe(false)
  })
  it('turning on creates the context and a beep plays one oscillator at the pitch; off stops it', () => {
    const osc = { type: '', frequency: { value: 0 }, connect: vi.fn(), start: vi.fn(), stop: vi.fn(), onended: null as null | (() => void) }
    const gain = { gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() }, connect: vi.fn() }
    const ctx = { currentTime: 1, destination: {}, state: 'running', resume: vi.fn(async () => {}), close: vi.fn(async () => {}), createOscillator: () => osc, createGain: () => gain }
    vi.stubGlobal('AudioContext', function () { return ctx })
    const t = new Tone()
    t.enable()
    expect(t.on).toBe(true)
    t.beep(10)
    expect(osc.frequency.value).toBeCloseTo(toneHz(10))
    expect(osc.start).toHaveBeenCalled()
    t.disable()
    expect(t.on).toBe(false)
    expect(ctx.close).toHaveBeenCalled()
    osc.start.mockClear()
    t.beep(10)
    expect(osc.start).not.toHaveBeenCalled()
  })
  it('does nothing and does not throw where Web Audio does not exist', () => {
    vi.stubGlobal('AudioContext', undefined)
    const t = new Tone()
    expect(() => t.enable()).not.toThrow()
    expect(t.on).toBe(false)
    expect(t.supported()).toBe(false)
  })
})
