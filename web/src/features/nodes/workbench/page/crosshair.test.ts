// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it, vi } from 'vitest'
import { crosshairFraction, getCrosshair, setCrosshair, subscribeCrosshair, svgTime, timeAtFraction } from './crosshair'

describe('crosshairFraction', () => {
  it('places a time along an axis, null outside it or when unset', () => {
    expect(crosshairFraction(150, 100, 200)).toBe(0.5)
    expect(crosshairFraction(100, 100, 200)).toBe(0)
    expect(crosshairFraction(250, 100, 200)).toBeNull()
    expect(crosshairFraction(50, 100, 200)).toBeNull()
    expect(crosshairFraction(null, 100, 200)).toBeNull()
    expect(crosshairFraction(150, 100, 100)).toBeNull()
  })
})

describe('timeAtFraction', () => {
  it('is the inverse, clamped to the axis', () => {
    expect(timeAtFraction(0.25, 100, 200)).toBe(125)
    expect(timeAtFraction(-1, 100, 200)).toBe(100)
    expect(timeAtFraction(2, 100, 200)).toBe(200)
  })
})

describe('the shared crosshair', () => {
  it('tells every subscriber once per change and stops after unsubscribe', () => {
    const a = vi.fn()
    const b = vi.fn()
    const offA = subscribeCrosshair(a)
    subscribeCrosshair(b)
    setCrosshair(5)
    setCrosshair(5)
    expect(getCrosshair()).toBe(5)
    expect(a).toHaveBeenCalledTimes(1)
    offA()
    setCrosshair(null)
    expect(a).toHaveBeenCalledTimes(1)
    expect(b).toHaveBeenCalledTimes(2)
  })
})

describe('svgTime', () => {
  it('turns a pointer x into a time on a plot drawn inside a viewBox that is scaled to the screen', () => {
    // viewBox 320 wide shown 640 px wide at x=100; plot runs from 34 to 312 in viewBox units.
    const rect = { left: 100, width: 640 }
    expect(svgTime(100 + 2 * 34, rect, 320, 34, 8, 1000, 2000)).toBe(1000)
    expect(svgTime(100 + 2 * 312, rect, 320, 34, 8, 1000, 2000)).toBe(2000)
    expect(svgTime(100 + 2 * 173, rect, 320, 34, 8, 1000, 2000)).toBeCloseTo(1500, 0)
  })
  it('clamps to the plot and is null for an empty rect', () => {
    expect(svgTime(0, { left: 100, width: 640 }, 320, 34, 8, 1000, 2000)).toBe(1000)
    expect(svgTime(5000, { left: 100, width: 640 }, 320, 34, 8, 1000, 2000)).toBe(2000)
    expect(svgTime(5, { left: 0, width: 0 }, 320, 34, 8, 1000, 2000)).toBeNull()
  })
})
