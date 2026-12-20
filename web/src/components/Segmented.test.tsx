// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { Segmented } from './Field'

function Demo() {
  const [v, setV] = useState('b')
  return <Segmented label="Range" value={v} onChange={setV} options={[{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }, { value: 'c', label: 'C' }]} />
}

describe('Segmented is a radio group with arrow keys', () => {
  it('only the selected option is in the tab order', () => {
    render(<Demo />)
    expect(screen.getByRole('radio', { name: 'B' }).getAttribute('tabindex')).toBe('0')
    expect(screen.getByRole('radio', { name: 'A' }).getAttribute('tabindex')).toBe('-1')
  })
  it('arrow keys move the selection and focus, wrapping at the ends', () => {
    render(<Demo />)
    const b = screen.getByRole('radio', { name: 'B' })
    b.focus()
    fireEvent.keyDown(b, { key: 'ArrowRight' })
    expect(screen.getByRole('radio', { name: 'C' }).getAttribute('aria-checked')).toBe('true')
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'C' }))
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' })
    expect(screen.getByRole('radio', { name: 'A' }).getAttribute('aria-checked')).toBe('true')
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowLeft' })
    expect(screen.getByRole('radio', { name: 'C' }).getAttribute('aria-checked')).toBe('true')
  })
})
