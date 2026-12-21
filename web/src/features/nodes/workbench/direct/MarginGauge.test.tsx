// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { marginBand } from '../../../../lib/signal'
import { GaugeReadout, MarginGauge } from './MarginGauge'
import type { Side } from './model'

const side = (margin: number | null, source: Side['source'] = 'trace', ts: number | null = 1_000): Side => ({
  snr: margin === null ? null : margin - 7.5,
  margin,
  band: marginBand(margin),
  source: margin === null ? null : source,
  ts: margin === null ? null : ts,
  sf: 7,
})

describe('MarginGauge', () => {
  it('describes both sides, with band words, in its accessible name', () => {
    render(<MarginGauge rx={side(12)} tx={side(4)} limitDb={-7.5} sf={7} name="Alder" self="Hilltop" />)
    const g = screen.getByRole('img')
    expect(g.getAttribute('aria-label')).toBe('Hilltop hears Alder at +12.0 dB over the decode limit, solid; Alder hears Hilltop at +4.0 dB, thin')
  })
  it('draws a missing side as "no reading", not a bar', () => {
    const { container } = render(<MarginGauge rx={side(5)} tx={side(null)} limitDb={-7.5} sf={7} name="Birch" self="Hilltop" />)
    expect(screen.getByRole('img').getAttribute('aria-label')).toContain('Birch hears Hilltop: no reading')
    expect(container.querySelectorAll('[data-side="tx"][data-kind="none"]')).toHaveLength(1)
    expect(container.querySelectorAll('[data-side="tx"][data-kind="positive"]')).toHaveLength(0)
    expect(container.textContent).toContain('no reading')
  })
  it('shows a stub, not a bar, for a margin under the limit, and says so', () => {
    const { container } = render(<MarginGauge rx={side(-3)} tx={side(0.5)} limitDb={-7.5} sf={7} name="Elm" self="Hilltop" />)
    expect(container.querySelectorAll('[data-side="rx"][data-kind="negative"]')).toHaveLength(1)
    expect(screen.getByRole('img').getAttribute('aria-label')).toContain('-3.0 dB over the decode limit, below limit')
    expect(screen.getByRole('img').getAttribute('aria-label')).toContain('0.5 dB, marginal')
  })
  it('labels the limit tick with the spreading factor in force', () => {
    const { container } = render(<MarginGauge rx={side(5)} tx={side(5)} limitDb={-12.5} sf={9} name="X" self="Hilltop" />)
    expect(container.textContent).toContain('limit -12.5 dB, SF9')
  })
  it('omits the spreading factor when it is not known', () => {
    const { container } = render(<MarginGauge rx={side(null)} tx={side(null)} limitDb={null} sf={null} name="X" self="Hilltop" />)
    expect(container.textContent).toContain('limit unknown')
  })
})

/** The text drawn, without the <title> tooltip child. */
const drawn = (el: Element | null) => [...(el?.childNodes ?? [])].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('')

describe('MarginGauge side labels', () => {
  it('names both radios above their halves, so the gauge reads without a caption', () => {
    const { container } = render(<MarginGauge rx={side(5)} tx={side(5)} limitDb={-7.5} sf={7} name="Alder" self="Hilltop" />)
    expect(drawn(container.querySelector('[data-label="rx"]'))).toBe('Hilltop hears')
    expect(container.querySelector('[data-label="rx"] title')?.textContent).toBe('Hilltop hears Alder')
    expect(drawn(container.querySelector('[data-label="tx"]'))).toBe('Alder hears')
  })
  it('shortens a long name in the drawing and keeps the whole name in a title', () => {
    const { container } = render(<MarginGauge rx={side(5)} tx={side(5)} limitDb={-7.5} sf={7} name="A very long neighbour name" self="Hilltop" />)
    const t = container.querySelector('[data-label="tx"]')!
    expect(drawn(t).length).toBeLessThan('A very long neighbour name hears'.length)
    expect(drawn(t)).toContain('…')
    expect(t.querySelector('title')?.textContent).toBe('A very long neighbour name hears Hilltop')
  })
})

describe('MarginGauge label width', () => {
  it('keeps each half label short enough that the two never meet at the centre line', () => {
    // 108 units per half at 7.5 px bold is about 21 characters; real names run to 23 and 18.
    const { container } = render(<MarginGauge rx={side(5)} tx={side(5)} limitDb={-7.5} sf={7} name="K1LRGR4M_CARPeater" self="NS-HRM-TIMBERLEA-BRUNEL" />)
    expect(drawn(container.querySelector('[data-label="rx"]')).length).toBeLessThanOrEqual(21)
    expect(drawn(container.querySelector('[data-label="tx"]')).length).toBeLessThanOrEqual(21)
  })
})

describe('GaugeReadout', () => {
  it('names who hears whom, and marks this repeater, for each side', () => {
    const { container } = render(<GaugeReadout rx={side(5)} tx={side(5)} now={6 * 60_000} self="Hilltop" name="Alder" />)
    expect(screen.getByText(/Alder hears/)).toBeTruthy()
    expect(container.textContent).toContain('Hilltop hears Alder')
    expect(container.textContent).toContain('Alder hears Hilltop')
    const own = container.querySelectorAll('[data-self]')
    expect(own).toHaveLength(2)
    expect([...own].every((n) => n.textContent === 'Hilltop')).toBe(true)
  })
  it('gives margin, band word, source and age for each side, and "no reading" for a missing one', () => {
    render(<GaugeReadout rx={side(12, 'neighbours', 60_000)} tx={side(null)} now={6 * 60_000} self="Hilltop" name="Alder" />)
    expect(screen.getByText('+12.0 dB')).toBeTruthy()
    expect(screen.getByText(/solid/)).toBeTruthy()
    expect(screen.getByText(/neighbour table, 5m ago/)).toBeTruthy()
    expect(screen.getByText('no reading')).toBeTruthy()
  })
})
