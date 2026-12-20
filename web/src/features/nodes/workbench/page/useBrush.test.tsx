// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { act, renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { getCrosshair, setCrosshair } from './crosshair'
import { useBrush } from './useBrush'

const s = (t: number | undefined) => ({ activeLabel: t })

describe('useBrush', () => {
  it('dragging across a chart reports the span, ordered, to the page', () => {
    const onBrush = vi.fn()
    const { result } = renderHook(() => useBrush([0, 1_000_000], onBrush))
    act(() => result.current.handlers.onMouseDown(s(600_000)))
    act(() => result.current.handlers.onMouseMove(s(200_000)))
    act(() => result.current.handlers.onMouseUp())
    expect(onBrush).toHaveBeenCalledWith(200_000, 600_000)
  })
  it('a click, or a drag narrower than a two-hundredth of the axis, brushes nothing', () => {
    const onBrush = vi.fn()
    const { result } = renderHook(() => useBrush([0, 1_000_000], onBrush))
    act(() => result.current.handlers.onMouseDown(s(100)))
    act(() => result.current.handlers.onMouseUp())
    act(() => result.current.handlers.onMouseDown(s(100)))
    act(() => result.current.handlers.onMouseMove(s(300)))
    act(() => result.current.handlers.onMouseUp())
    expect(onBrush).not.toHaveBeenCalled()
  })
  it('hovering moves the linked crosshair and leaving clears it', () => {
    const { result } = renderHook(() => useBrush([0, 1_000_000], vi.fn()))
    act(() => result.current.handlers.onMouseMove(s(5000)))
    expect(getCrosshair()).toBe(5000)
    act(() => result.current.handlers.onMouseLeave())
    expect(getCrosshair()).toBeNull()
    setCrosshair(null)
  })
  it('without a handler a drag does nothing', () => {
    const { result } = renderHook(() => useBrush([0, 1_000_000], undefined))
    act(() => result.current.handlers.onMouseDown(s(1)))
    act(() => result.current.handlers.onMouseMove(s(900_000)))
    expect(result.current.area).toBeNull()
  })
})
