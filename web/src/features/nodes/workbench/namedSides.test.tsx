// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { LinkSample } from '../../../api/types'
import { ChangeTable } from './ChangeTable'
import { neighbourChanges } from './compare'
import { Heatmaps } from './Heatmaps'

vi.mock('./usePeerLabel', () => ({ usePeerLabel: () => (p: string) => (p === 'aabbccdd' ? 'Alder' : p) }))

const H = 3_600_000
const link = (ts: number): LinkSample => ({ ts, peer: 'aabbccdd', source: 'trace', ok: true, route: 'direct', via: [], from: '', to: '', sf: 7, rx_snr: 3, tx_snr: 2 })

describe('Heatmaps', () => {
  it('names both radios in the two link maps', () => {
    render(<Heatmaps rows={[]} links={[link(10 * H)]} peers={['aabbccdd']} peer="aabbccdd" onPeer={() => {}} range={{ from: 0, to: 24 * H }} markers={[]} self="Hilltop" />)
    expect(screen.getByText('Hilltop hears Alder')).toBeInTheDocument()
    expect(screen.getByText('Alder hears Hilltop')).toBeInTheDocument()
  })
})

describe('ChangeTable', () => {
  const changes = neighbourChanges([link(2 * H), link(30 * H)], { from: 0, to: 24 * H }, { from: 24 * H, to: 48 * H })
  it('heads each direction with who hears whom', () => {
    render(<ChangeTable changes={changes} selected={null} onSelect={() => {}} self="Hilltop" />)
    expect(screen.getByRole('columnheader', { name: 'Hilltop hears it (margin, dB)' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'It hears Hilltop (margin, dB)' })).toBeInTheDocument()
  })
})
