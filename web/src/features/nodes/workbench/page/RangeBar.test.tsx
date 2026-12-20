// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { RangeBar } from './RangeBar'
import { resolveRange } from './range'

const NOW = Date.UTC(2026, 11, 20, 12, 0)
const D = 86_400_000
function show(state: Parameters<typeof resolveRange>[0], isDefault: boolean) {
  const h = { onPreset: vi.fn(), onCustom: vi.fn(), onReset: vi.fn() }
  render(<RangeBar range={resolveRange(state, NOW)} isDefault={isDefault} label="x" {...h} />)
  return h
}

describe('RangeBar', () => {
  it('marks the current preset and picks another', () => {
    const h = show({ range: '7d', from: null, to: null }, true)
    expect(screen.getByRole('radio', { name: '7 d' }).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByRole('radio', { name: '24 h' }))
    expect(h.onPreset).toHaveBeenCalledWith('24h')
  })
  it('the reset control is always there, disabled at the default', () => {
    show({ range: '7d', from: null, to: null }, true)
    expect((screen.getByRole('button', { name: /reset range/i }) as HTMLButtonElement).disabled).toBe(true)
  })
  it('a custom range selects "Custom", shows from and to, and can be reset', () => {
    const h = show({ range: '7d', from: NOW - 3 * D, to: NOW - D }, false)
    expect(screen.getByRole('radio', { name: 'Custom' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByLabelText('From')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /reset range/i }))
    expect(h.onReset).toHaveBeenCalled()
  })
  it('an end before the start is refused with a message and not sent', () => {
    const h = show({ range: '7d', from: NOW - 3 * D, to: NOW - D }, false)
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2000-01-01T00:00' } })
    expect(h.onCustom).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toMatch(/end must be after/i)
  })
})
