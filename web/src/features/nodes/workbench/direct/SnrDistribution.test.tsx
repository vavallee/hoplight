// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { SnrDistribution } from './SnrDistribution'

describe('SnrDistribution', () => {
  it('states count and median per direction and the limit', () => {
    render(<SnrDistribution series={[{ label: 'Repeater hears it', values: [1, 2, 3, 4, 5, 6] }, { label: 'It hears the repeater', values: [] }]} limitDb={-7.5} />)
    expect(screen.getByText(/6 readings, median 3.5 dB/)).toBeTruthy()
    expect(screen.getByText(/It hears the repeater/).parentElement?.textContent).toContain('no readings')
    expect(screen.getByText(/decode limit, -7.5 dB SNR/)).toBeTruthy()
  })
  it('draws points, not a box, under five values', () => {
    const { container } = render(<SnrDistribution series={[{ label: 'A', values: [1, 2] }]} limitDb={null} />)
    expect(container.querySelectorAll('circle')).toHaveLength(2)
    expect(container.querySelectorAll('rect')).toHaveLength(0)
  })
  it('says so when there is nothing to draw', () => {
    render(<SnrDistribution series={[{ label: 'A', values: [] }]} limitDb={null} />)
    expect(screen.getByText('No SNR readings in this range.')).toBeTruthy()
  })
})
