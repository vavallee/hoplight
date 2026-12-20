// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { PolarPanelView } from './PolarPanel'
import { TopologyPanelView } from './TopologyPanel'
import type { PolarMarkModel, TopologyModel } from './topology'

const model: TopologyModel = {
  rings: 1,
  nodes: [
    { id: 'R', label: 'Maple Bluff RPT', kind: 'repeater', ring: 0, x: 0, y: 0 },
    { id: 'q', label: 'Quarry Gate', kind: 'neighbour', ring: 1, x: 0, y: -1 },
    { id: 'f', label: 'Fox Run', kind: 'neighbour', ring: 1, x: 1, y: 0 },
    { id: 'x', label: 'Silent One', kind: 'neighbour', ring: 1, x: 0, y: 1 },
    { id: 'self', label: 'My radio', kind: 'self', ring: 1, x: -1, y: 0 },
  ],
  edges: [
    { from: 'R', to: 'q', band: 'solid', margin: 14.2, measured: true, active: false },
    { from: 'R', to: 'f', band: 'marginal', margin: 1.5, measured: true, active: false },
    { from: 'R', to: 'x', band: 'none', margin: null, measured: false, active: false },
    { from: 'R', to: 'self', band: 'thin', margin: 5, measured: true, active: true },
  ],
}

describe('TopologyPanelView', () => {
  it('names every edge with its margin and band word, and "no reading" for an unmeasured one', () => {
    render(<TopologyPanelView model={model} sel={null} onSelect={() => {}} />)
    expect(screen.getByRole('group').getAttribute('aria-label')).toContain('4 links')
    expect(screen.getByRole('button', { name: /Quarry Gate: \+14.2 dB, solid/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Fox Run: \+1.5 dB, marginal/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Silent One: no reading/ })).toBeTruthy()
  })
  it('selects a neighbour on click and on Enter, but not my radio', () => {
    const onSelect = vi.fn()
    render(<TopologyPanelView model={model} sel={null} onSelect={onSelect} />)
    fireEvent.click(screen.getByRole('button', { name: /Quarry Gate/ }))
    fireEvent.keyDown(screen.getByRole('button', { name: /Fox Run/ }), { key: 'Enter' })
    expect(onSelect.mock.calls).toEqual([['q'], ['f']])
    expect(screen.queryByRole('button', { name: /My radio/ })).toBeNull()
  })
  it('marks the active route and my radio in words', () => {
    render(<TopologyPanelView model={model} sel="q" onSelect={() => {}} />)
    expect(screen.getByText(/Route in use/)).toBeTruthy()
    expect(screen.getByRole('button', { name: /Quarry Gate/ }).getAttribute('aria-pressed')).toBe('true')
  })
})

const marks: PolarMarkModel[] = [
  { id: 'a', label: 'Quarry Gate', km: 2.1, bearing: 40, band: 'solid', margin: 14, selected: false },
  { id: 'b', label: 'Fox Run', km: 5.4, bearing: 200, band: 'marginal', margin: 1, selected: true },
]

describe('PolarPanelView', () => {
  it('draws one control per placed neighbour with distance, bearing and band in its name', () => {
    render(<PolarPanelView marks={marks} unplaced={['Elm Crossing']} noOrigin={false} onSelect={() => {}} units="metric" />)
    expect(screen.getByRole('button', { name: /Fox Run: 5.4 km at 200°, \+1.0 dB, marginal/ }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByText(/1 not shown: no position/)).toBeTruthy()
  })
  it('explains when the repeater has no position', () => {
    render(<PolarPanelView marks={[]} unplaced={['A', 'B']} noOrigin onSelect={() => {}} units="metric" />)
    expect(screen.getByText(/This repeater has no position/)).toBeTruthy()
  })
  it('explains when no neighbour has a position', () => {
    render(<PolarPanelView marks={[]} unplaced={['A']} noOrigin={false} onSelect={() => {}} units="metric" />)
    expect(screen.getByText(/No neighbour has a position/)).toBeTruthy()
  })
})
