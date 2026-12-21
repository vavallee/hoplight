// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, describe, expect, it } from 'vitest'
import { applyWorkbenchPatch, parseWorkbenchState, RANGE_STORE, useWorkbenchState } from './useWorkbenchState'

afterEach(() => localStorage.clear())

describe('parseWorkbenchState', () => {
  it('defaults to the links view with no range or selection', () => {
    expect(parseWorkbenchState(new URLSearchParams(''))).toEqual({ view: 'links', range: '7d', from: null, to: null, sel: null, cursor: null })
  })
  it('reads every param', () => {
    expect(parseWorkbenchState(new URLSearchParams('view=manage&from=1000&to=2000&sel=7a'))).toEqual({ view: 'manage', range: '7d', from: 1000, to: 2000, sel: '7a', cursor: null })
  })
  it('falls back on invalid values', () => {
    expect(parseWorkbenchState(new URLSearchParams('view=nope&from=abc&to=-4')).view).toBe('links')
    expect(parseWorkbenchState(new URLSearchParams('view=nope&from=abc&to=-4'))).toMatchObject({ from: null, to: null })
  })
  it('drops a range whose end is not after its start', () => {
    expect(parseWorkbenchState(new URLSearchParams('from=2000&to=1000'))).toMatchObject({ from: null, to: null })
  })
})

describe('range preset and playhead params', () => {
  it('reads the preset and the playhead', () => {
    expect(parseWorkbenchState(new URLSearchParams('range=24h&cursor=1700000000000'))).toMatchObject({ range: '24h', cursor: 1700000000000 })
  })
  it('an unknown preset falls back to 7 days', () => {
    expect(parseWorkbenchState(new URLSearchParams('range=3y')).range).toBe('7d')
  })
  it('writes the preset and playhead, and omits a null playhead', () => {
    const p = applyWorkbenchPatch(new URLSearchParams(''), { range: '30d', cursor: 123 })
    expect(p.toString()).toBe('range=30d&cursor=123')
    expect(applyWorkbenchPatch(p, { cursor: null }).toString()).toBe('range=30d')
  })
  it('writes the default preset too, so a shared link carries the range the sender saw', () => {
    expect(applyWorkbenchPatch(new URLSearchParams(''), { range: '7d' }).toString()).toBe('range=7d')
  })
})

describe('the remembered range', () => {
  it('is used when the URL names no range', () => {
    expect(parseWorkbenchState(new URLSearchParams(''), '24h').range).toBe('24h')
  })
  it('loses to a range in the URL', () => {
    expect(parseWorkbenchState(new URLSearchParams('range=30d'), '24h').range).toBe('30d')
  })
  it('falls back to 7 days when the remembered value is not a preset', () => {
    expect(parseWorkbenchState(new URLSearchParams(''), 'bogus').range).toBe('7d')
    expect(parseWorkbenchState(new URLSearchParams(''), null).range).toBe('7d')
  })
  it('an unknown range in the URL does not fall through to the remembered one', () => {
    expect(parseWorkbenchState(new URLSearchParams('range=3y'), '24h').range).toBe('7d')
  })
  it('a custom from and to is not replaced by the remembered preset', () => {
    expect(parseWorkbenchState(new URLSearchParams('from=1000&to=2000'), '24h')).toMatchObject({ from: 1000, to: 2000 })
  })
  it('the hook remembers a chosen preset and uses it on the next load', () => {
    const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter initialEntries={['/x']}>{children}</MemoryRouter>
    const first = renderHook(() => useWorkbenchState(), { wrapper })
    act(() => first.result.current.set({ range: '24h' }))
    expect(localStorage.getItem(RANGE_STORE)).toBe('24h')
    first.unmount()
    const second = renderHook(() => useWorkbenchState(), { wrapper })
    expect(second.result.current.state.range).toBe('24h')
  })
  it('a custom window is not remembered', () => {
    const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter initialEntries={['/x']}>{children}</MemoryRouter>
    const { result } = renderHook(() => useWorkbenchState(), { wrapper })
    act(() => result.current.set({ from: 1000, to: 2000 }))
    expect(localStorage.getItem(RANGE_STORE)).toBeNull()
  })
  it('a link opened with a range does not overwrite the remembered one', () => {
    localStorage.setItem(RANGE_STORE, '24h')
    const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter initialEntries={['/x?range=30d']}>{children}</MemoryRouter>
    const { result } = renderHook(() => useWorkbenchState(), { wrapper })
    expect(result.current.state.range).toBe('30d')
    expect(localStorage.getItem(RANGE_STORE)).toBe('24h')
  })
})

describe('the aim view', () => {
  it('is a view value: ?view=aim survives a reload and a radio selection is kept in sel', () => {
    expect(parseWorkbenchState(new URLSearchParams('view=aim&sel=radio'))).toMatchObject({ view: 'aim', sel: 'radio' })
    expect(applyWorkbenchPatch(new URLSearchParams(''), { view: 'aim' }).toString()).toBe('view=aim')
  })
})

describe('applyWorkbenchPatch', () => {
  it('keeps other params and removes defaults', () => {
    const p = applyWorkbenchPatch(new URLSearchParams('foo=1&view=manage&sel=7a'), { view: 'links', sel: null })
    expect(p.toString()).toBe('foo=1')
  })
  it('round-trips every param', () => {
    const p = applyWorkbenchPatch(new URLSearchParams(''), { view: 'experiment', from: 5, to: 9, sel: 'ab' })
    expect(parseWorkbenchState(p)).toEqual({ view: 'experiment', range: '7d', from: 5, to: 9, sel: 'ab', cursor: null })
  })
})

describe('useWorkbenchState', () => {
  it('writes to the URL without dropping other params', () => {
    const wrapper = ({ children }: { children: ReactNode }) => <MemoryRouter initialEntries={['/x?keep=1']}>{children}</MemoryRouter>
    const { result } = renderHook(() => ({ wb: useWorkbenchState(), loc: useLocation() }), { wrapper })
    act(() => result.current.wb.set({ view: 'manage' }))
    expect(result.current.wb.state.view).toBe('manage')
    expect(result.current.loc.search).toContain('keep=1')
    expect(result.current.loc.search).toContain('view=manage')
  })
})
