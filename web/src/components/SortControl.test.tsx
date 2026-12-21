// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { SortControl } from './SortControl'

const options = [
  { value: 'margin', label: 'Margin' },
  { value: 'name', label: 'Name' },
]

function setup(over: Partial<Parameters<typeof SortControl>[0]> = {}) {
  const onKey = vi.fn()
  const onToggle = vi.fn()
  render(<SortControl label="Sort by" options={options} value="margin" dirLabel="Weakest first" onKey={onKey} onToggle={onToggle} {...over} />)
  return { onKey, onToggle }
}

describe('SortControl', () => {
  it('is a labelled dropdown listing every option', () => {
    setup()
    const sel = screen.getByLabelText('Sort by') as HTMLSelectElement
    expect(sel.tagName).toBe('SELECT')
    expect([...sel.options].map((o) => o.text)).toEqual(['Margin', 'Name'])
    expect(sel.value).toBe('margin')
  })
  it('reports a chosen key', () => {
    const { onKey } = setup()
    fireEvent.change(screen.getByLabelText('Sort by'), { target: { value: 'name' } })
    expect(onKey).toHaveBeenCalledWith('name')
  })
  it('shows the order in words and flips it from one button', () => {
    const { onToggle } = setup()
    const b = screen.getByRole('button', { name: /Weakest first/ })
    expect(b.textContent).toContain('Weakest first')
    fireEvent.click(b)
    expect(onToggle).toHaveBeenCalledTimes(1)
  })
})
