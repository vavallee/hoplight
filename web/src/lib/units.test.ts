// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { loadUnits, saveUnits, useUnits } from './units'

beforeEach(() => localStorage.clear())

describe('unit preference', () => {
  it('is metric until chosen', () => {
    expect(loadUnits()).toBe('metric')
  })
  it('is remembered in this browser', () => {
    saveUnits('imperial')
    expect(loadUnits()).toBe('imperial')
  })
  it('falls back to metric for a stored value it does not know', () => {
    localStorage.setItem('hoplight.units', 'furlongs')
    expect(loadUnits()).toBe('metric')
  })
  it('updates every component using it', () => {
    const a = renderHook(() => useUnits())
    const b = renderHook(() => useUnits())
    act(() => a.result.current[1]('imperial'))
    expect(a.result.current[0]).toBe('imperial')
    expect(b.result.current[0]).toBe('imperial')
  })
})
