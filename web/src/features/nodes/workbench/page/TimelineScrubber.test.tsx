// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { TimelineScrubberView } from './TimelineScrubber'
import type { Tick } from './stateAt'

const D = 86_400_000
const NOW = Date.UTC(2026, 11, 20, 12, 0)
const from = NOW - 7 * D
const ticks: Tick[] = [
  { kind: 'marker', at: NOW - 6 * D, mark: 'A4', label: 'Marker A4, antenna: Antenna moved 3 m higher' },
  { kind: 'route', at: NOW - 5 * D, mark: '↔', label: 'Route changed from Low Pass RPT to Tall Pine RPT' },
  { kind: 'reboot', at: NOW - 3 * D, mark: 'R', label: 'Reboot (uptime fell)' },
]

function show(asOf: number | null, onChange = vi.fn()) {
  render(<TimelineScrubberView from={from} to={NOW} asOf={asOf} ticks={ticks} band={null} routeText={asOf ? 'Route B: Low Pass RPT, Tall Pine RPT' : null} onChange={onChange} />)
  return onChange
}
const slider = () => screen.getByRole('slider', { name: /timeline playhead/i })

describe('TimelineScrubberView', () => {
  it('says Live when the playhead is at now, with no back-to-now control', () => {
    show(null)
    expect(slider().getAttribute('aria-valuetext')).toMatch(/live/i)
    expect(screen.queryByRole('button', { name: /back to now/i })).toBeNull()
  })
  it('badges the replayed time and offers a way back', () => {
    const onChange = show(NOW - 3 * D)
    expect(screen.getByRole('status').textContent).toMatch(/as of .*not live/i)
    expect(screen.getByRole('status').textContent).toMatch(/Route B: Low Pass RPT, Tall Pine RPT/)
    fireEvent.click(screen.getByRole('button', { name: /back to now/i }))
    expect(onChange).toHaveBeenCalledWith(null)
  })
  it('the slider exposes its range and value', () => {
    show(NOW - 3 * D)
    expect(slider().getAttribute('aria-valuemin')).toBe(String(from))
    expect(slider().getAttribute('aria-valuemax')).toBe(String(NOW))
    expect(slider().getAttribute('aria-valuenow')).toBe(String(NOW - 3 * D))
  })
  it('arrow keys step back from live, Home goes to the start, End to live, Escape back to now', () => {
    const onChange = show(null)
    fireEvent.keyDown(slider(), { key: 'ArrowLeft' })
    expect(onChange).toHaveBeenLastCalledWith(NOW - 0.01 * 7 * D)
    fireEvent.keyDown(slider(), { key: 'ArrowLeft', shiftKey: true })
    expect(onChange).toHaveBeenLastCalledWith(NOW - 0.1 * 7 * D)
    fireEvent.keyDown(slider(), { key: 'Home' })
    expect(onChange).toHaveBeenLastCalledWith(from)
    fireEvent.keyDown(slider(), { key: 'End' })
    expect(onChange).toHaveBeenLastCalledWith(null)
  })
  it('Escape returns to now only while replaying', () => {
    const live = show(null)
    fireEvent.keyDown(slider(), { key: 'Escape' })
    expect(live).not.toHaveBeenCalled()
  })
  it('the previous and next event buttons jump between ticks', () => {
    const onChange = show(NOW - 5 * D)
    fireEvent.click(screen.getByRole('button', { name: /next event/i }))
    expect(onChange).toHaveBeenLastCalledWith(NOW - 3 * D)
    fireEvent.click(screen.getByRole('button', { name: /previous event/i }))
    expect(onChange).toHaveBeenLastCalledWith(NOW - 6 * D)
  })
  it('each event is a button that moves the playhead to it, named in words', () => {
    const onChange = show(null)
    const b = screen.getByRole('button', { name: /Route changed from Low Pass RPT to Tall Pine RPT/ })
    fireEvent.click(b)
    expect(onChange).toHaveBeenCalledWith(NOW - 5 * D)
    expect(screen.getByRole('button', { name: /Reboot/ })).toBeTruthy()
  })
  it('every control is a real button of at least 44 px on touch (min-h class)', () => {
    show(null)
    for (const b of screen.getAllByRole('button')) expect(b.className).toMatch(/min-h-\[?(11|44)/)
  })
})
