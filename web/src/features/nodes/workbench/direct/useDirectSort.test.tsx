// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter, useLocation } from 'react-router'
import { afterEach, describe, expect, it } from 'vitest'
import { SORT_STORE, useDirectSort } from './useDirectSort'

afterEach(() => localStorage.clear())

const at = (url: string) => ({ children }: { children: ReactNode }) => <MemoryRouter initialEntries={[url]}>{children}</MemoryRouter>

describe('useDirectSort', () => {
  it('starts with the weakest margin first', () => {
    const { result } = renderHook(() => useDirectSort(), { wrapper: at('/x') })
    expect(result.current.sort).toEqual({ key: 'margin', dir: 'asc' })
  })
  it('reads the sort from the URL', () => {
    const { result } = renderHook(() => useDirectSort(), { wrapper: at('/x?sort=name&dir=desc') })
    expect(result.current.sort).toEqual({ key: 'name', dir: 'desc' })
  })
  it('writes a choice to the URL, keeping other params, and remembers it', () => {
    const { result } = renderHook(() => ({ s: useDirectSort(), loc: useLocation() }), { wrapper: at('/x?keep=1') })
    act(() => result.current.s.setSort({ key: 'age', dir: 'desc' }))
    expect(result.current.s.sort).toEqual({ key: 'age', dir: 'desc' })
    expect(result.current.loc.search).toContain('keep=1')
    expect(result.current.loc.search).toContain('sort=age')
    expect(result.current.loc.search).toContain('dir=desc')
    expect(localStorage.getItem(SORT_STORE)).toBe('age:desc')
  })
  it('uses the remembered choice on a fresh page', () => {
    localStorage.setItem(SORT_STORE, 'replies:desc')
    const { result } = renderHook(() => useDirectSort(), { wrapper: at('/x') })
    expect(result.current.sort).toEqual({ key: 'replies', dir: 'desc' })
  })
  it('a link with a sort does not overwrite the remembered one', () => {
    localStorage.setItem(SORT_STORE, 'replies:desc')
    const { result } = renderHook(() => useDirectSort(), { wrapper: at('/x?sort=name') })
    expect(result.current.sort).toEqual({ key: 'name', dir: 'asc' })
    expect(localStorage.getItem(SORT_STORE)).toBe('replies:desc')
  })
})
