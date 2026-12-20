// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { Permission } from '../../../../api/types'
import { buildCommands, type Gating, type PaletteContext } from './commands'
import { PaletteView } from './PaletteView'

const run = () => vi.fn()
const ctx = (): PaletteContext => ({
  repeaterName: 'Maple Bluff RPT',
  views: [{ id: 'links', label: 'Links' }, { id: 'manage', label: 'Manage' }],
  hasAim: false,
  neighbours: [{ key: 'a1', name: 'Quarry Gate RPT' }],
  repeaters: [{ key: 'c3', name: 'Cedar Gap RPT' }],
  currentKey: 'd4',
  canTrace: true,
  inFlight: false,
  go: { view: run(), select: run(), request: run(), copyKey: run(), markEvent: run(), linkTest: run(), openRepeater: run() },
})
const can = (...p: Permission[]): Gating => ({ can: (x) => p.includes(x), tx: { busy: false, waitMs: 0 } })

function Harness({ c, g }: { c: PaletteContext; g: Gating }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button onClick={() => setOpen(true)}>Commands</button>
      <PaletteView open={open} onClose={() => setOpen(false)} commands={buildCommands(c)} gating={g} />
    </>
  )
}
const openIt = () => fireEvent.click(screen.getByRole('button', { name: 'Commands' }))
const box = () => screen.getByRole('combobox', { name: /command/i })

describe('PaletteView', () => {
  it('opens as a modal dialog with a focused combobox and a listbox of options', () => {
    render(<Harness c={ctx()} g={can('network:diagnose')} />)
    openIt()
    expect(screen.getByRole('dialog', { name: /command palette/i }).getAttribute('aria-modal')).toBe('true')
    expect(document.activeElement).toBe(box())
    expect(screen.getByRole('listbox')).toBeTruthy()
    expect(screen.getAllByRole('option').length).toBeGreaterThan(3)
  })
  it('typing filters; Down then Enter runs the highlighted command and closes', async () => {
    const c = ctx()
    render(<Harness c={c} g={can('network:diagnose', 'repeater:admin')} />)
    openIt()
    fireEvent.change(box(), { target: { value: 'quarry' } })
    const opts = screen.getAllByRole('option')
    expect(opts.map((o) => o.textContent)).toEqual(expect.arrayContaining([expect.stringContaining('Go to Quarry Gate RPT')]))
    expect(box().getAttribute('aria-activedescendant')).toBe(opts[0]!.id)
    fireEvent.keyDown(box(), { key: 'ArrowDown' })
    expect(box().getAttribute('aria-activedescendant')).toBe(opts[1]!.id)
    fireEvent.keyDown(box(), { key: 'ArrowUp' })
    fireEvent.keyDown(box(), { key: 'Enter' })
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => expect(c.go.select).toHaveBeenCalledWith('a1'))
  })
  it('a command without permission is shown disabled with its reason and Enter does not run it', () => {
    const c = ctx()
    render(<Harness c={c} g={can()} />)
    openIt()
    fireEvent.change(box(), { target: { value: 'request status' } })
    const o = screen.getAllByRole('option')[0]!
    expect(o.getAttribute('aria-disabled')).toBe('true')
    expect(within(o).getByText(/requires the "network:diagnose" permission/i)).toBeTruthy()
    fireEvent.keyDown(box(), { key: 'Enter' })
    expect(c.go.request).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toBeTruthy()
  })
  it('a transmitting command says it sends one packet', () => {
    render(<Harness c={ctx()} g={can('network:diagnose')} />)
    openIt()
    fireEvent.change(box(), { target: { value: 'request status' } })
    expect(screen.getAllByRole('option')[0]!.textContent).toMatch(/sends one packet/)
  })
  it('Escape closes it and focus goes back to the button that opened it', () => {
    render(<Harness c={ctx()} g={can()} />)
    const opener = screen.getByRole('button', { name: 'Commands' })
    opener.focus()
    openIt()
    fireEvent.keyDown(box(), { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })
  it('says so when nothing matches', () => {
    render(<Harness c={ctx()} g={can()} />)
    openIt()
    fireEvent.change(box(), { target: { value: 'zzzzzz' } })
    expect(screen.queryAllByRole('option')).toHaveLength(0)
    expect(screen.getByText(/no command matches/i)).toBeTruthy()
  })
  it('Tab stays inside the dialog', () => {
    render(<Harness c={ctx()} g={can()} />)
    openIt()
    fireEvent.keyDown(box(), { key: 'Tab' })
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true)
  })
})
