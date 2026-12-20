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
    render(<MarginGauge rx={side(12)} tx={side(4)} limitDb={-7.5} sf={7} name="Alder" />)
    const g = screen.getByRole('img')
    expect(g.getAttribute('aria-label')).toBe('Alder: repeater hears it at +12.0 dB over the decode limit, solid; it hears the repeater at +4.0 dB, thin')
  })
  it('draws a missing side as "no reading", not a bar', () => {
    const { container } = render(<MarginGauge rx={side(5)} tx={side(null)} limitDb={-7.5} sf={7} name="Birch" />)
    expect(screen.getByRole('img').getAttribute('aria-label')).toContain('it hears the repeater: no reading')
    expect(container.querySelectorAll('[data-side="tx"][data-kind="none"]')).toHaveLength(1)
    expect(container.querySelectorAll('[data-side="tx"][data-kind="positive"]')).toHaveLength(0)
    expect(container.textContent).toContain('no reading')
  })
  it('shows a stub, not a bar, for a margin under the limit, and says so', () => {
    const { container } = render(<MarginGauge rx={side(-3)} tx={side(0.5)} limitDb={-7.5} sf={7} name="Elm" />)
    expect(container.querySelectorAll('[data-side="rx"][data-kind="negative"]')).toHaveLength(1)
    expect(screen.getByRole('img').getAttribute('aria-label')).toContain('-3.0 dB over the decode limit, below limit')
    expect(screen.getByRole('img').getAttribute('aria-label')).toContain('0.5 dB, marginal')
  })
  it('labels the limit tick with the spreading factor in force', () => {
    const { container } = render(<MarginGauge rx={side(5)} tx={side(5)} limitDb={-12.5} sf={9} name="X" />)
    expect(container.textContent).toContain('limit -12.5 dB, SF9')
  })
  it('omits the spreading factor when it is not known', () => {
    const { container } = render(<MarginGauge rx={side(null)} tx={side(null)} limitDb={null} sf={null} name="X" />)
    expect(container.textContent).toContain('limit unknown')
  })
})

describe('GaugeReadout', () => {
  it('gives margin, band word, source and age for each side, and "no reading" for a missing one', () => {
    render(<GaugeReadout rx={side(12, 'neighbours', 60_000)} tx={side(null)} now={6 * 60_000} />)
    expect(screen.getByText('+12.0 dB')).toBeTruthy()
    expect(screen.getByText(/solid/)).toBeTruthy()
    expect(screen.getByText(/neighbour table, 5m ago/)).toBeTruthy()
    expect(screen.getByText('no reading')).toBeTruthy()
  })
})
