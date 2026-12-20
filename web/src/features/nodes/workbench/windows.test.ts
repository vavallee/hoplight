// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { Marker } from '../../../api/types'
import { defaultSetup, resolveWindows, windowProblem } from './windows'

const D = 86_400_000
const now = Date.UTC(2030, 5, 20, 9)
const mk = (id: number, atMs: number, kind: Marker['kind']): Marker => ({ id, public_key: 'ab', at: new Date(atMs).toISOString(), kind, label: 'm', note: '', created_by: null, created_at: '' })

describe('default setup', () => {
  it('uses the newest antenna marker, 7 days each side', () => {
    const ms = [mk(1, now - 20 * D, 'antenna'), mk(2, now - 6 * D, 'antenna'), mk(3, now - 2 * D, 'note')]
    expect(defaultSetup(ms, now)).toMatchObject({ mode: 'marker', markerId: 2, spanDays: 7, sameHours: false })
  })
  it('falls back to the newest marker of any kind, then to two custom weeks', () => {
    expect(defaultSetup([mk(3, now - 2 * D, 'note')], now).markerId).toBe(3)
    const none = defaultSetup([], now)
    expect(none.mode).toBe('custom')
    expect(none.a).toEqual({ from: now - 14 * D, to: now - 7 * D })
    expect(none.b).toEqual({ from: now - 7 * D, to: now })
  })
})

describe('resolveWindows', () => {
  it('builds before and after a marker, cut off at now', () => {
    const m = mk(2, now - 6 * D, 'antenna')
    const s = { ...defaultSetup([m], now), spanDays: 7 }
    expect(resolveWindows(s, [m], now)).toEqual({ a: { from: now - 13 * D, to: now - 6 * D }, b: { from: now - 6 * D, to: now } })
  })
  it('returns null when the marker was deleted', () => {
    expect(resolveWindows({ ...defaultSetup([mk(2, now - 6 * D, 'antenna')], now) }, [], now)).toBeNull()
  })
  it('uses the custom windows as given', () => {
    const s = { ...defaultSetup([], now), a: { from: 1, to: 5 }, b: { from: 5, to: 9 } }
    expect(resolveWindows(s, [], now)).toEqual({ a: { from: 1, to: 5 }, b: { from: 5, to: 9 } })
  })
})

describe('windowProblem', () => {
  it('rejects a window that ends before it starts or is empty', () => {
    expect(windowProblem({ from: 5, to: 5 }, 'A')).toMatch(/A/)
    expect(windowProblem({ from: 9, to: 5 }, 'B')).toMatch(/B/)
    expect(windowProblem({ from: 5, to: 9 }, 'A')).toBeNull()
  })
})
