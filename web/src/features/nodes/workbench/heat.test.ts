// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { cellOf, hourDayGrid, hourProfile, rangeOf, sequentialShade } from './heat'

const H = 3_600_000
const D = 24 * H
const utc = { hourOf: (ts: number) => new Date(ts).getUTCHours(), dayStart: (ts: number) => Math.floor(ts / D) * D }
const t0 = 100 * D

describe('hourDayGrid', () => {
  it('has one row per day touched by the range and 24 cells in each', () => {
    const g = hourDayGrid([], { from: t0 + 5 * H, to: t0 + 2 * D + 1 * H }, utc)
    expect(g.days).toEqual([t0, t0 + D, t0 + 2 * D])
    expect(g.cells).toHaveLength(3 * 24)
    expect(g.cells.every((c) => c.value === null && c.n === 0)).toBe(true)
  })
  it('takes the median of the samples in an hour and counts them', () => {
    const s = [1, 2, 9].map((v, i) => ({ ts: t0 + D + 14 * H + i * 60_000, v }))
    const g = hourDayGrid(s, { from: t0, to: t0 + 3 * D }, utc)
    expect(cellOf(g, 1, 14)).toEqual({ day: 1, hour: 14, value: 2, n: 3 })
    expect(cellOf(g, 1, 15)).toEqual({ day: 1, hour: 15, value: null, n: 0 })
  })
  it('ignores samples outside the range', () => {
    const g = hourDayGrid([{ ts: t0 - H, v: 5 }, { ts: t0 + 9 * D, v: 5 }], { from: t0, to: t0 + 2 * D }, utc)
    expect(g.cells.every((c) => c.n === 0)).toBe(true)
  })
})

describe('hourProfile', () => {
  it('finds the hour of day that is higher every day', () => {
    const s = []
    for (let d = 0; d < 7; d++) for (let h = 0; h < 24; h++) s.push({ ts: t0 + d * D + h * H, v: -110 + (h === 18 ? 6 : 0) })
    const g = hourDayGrid(s, { from: t0, to: t0 + 7 * D }, utc)
    const p = hourProfile(g)
    expect(p).toHaveLength(24)
    expect(p.indexOf(Math.max(...(p as number[])))).toBe(18)
  })
})

describe('colour scale', () => {
  it('rangeOf ignores empty cells and is null without data', () => {
    expect(rangeOf(hourDayGrid([], { from: t0, to: t0 + D }, utc))).toBeNull()
    const g = hourDayGrid([{ ts: t0 + H, v: -100 }, { ts: t0 + 2 * H, v: -90 }], { from: t0, to: t0 + D }, utc)
    expect(rangeOf(g)).toEqual([-100, -90])
  })
  it('sequentialShade runs from light to dark and clamps', () => {
    const lo = sequentialShade(0)
    const hi = sequentialShade(1)
    expect(lo).not.toBe(hi)
    expect(sequentialShade(-3)).toBe(lo)
    expect(sequentialShade(9)).toBe(hi)
  })
})
