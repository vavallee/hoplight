// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import type { LinkSample, Neighbor } from '../../../../api/types'
import { DirectLaneView } from './DirectLane'
import { buildDirectRows, type SortKey } from './model'

const H = 3_600_000
const NOW = 1_800_000_000_000
const k = (c: string) => c.repeat(64)
const names: Record<string, string> = { [k('a')]: 'Quarry Gate', [k('b')]: 'Stone Bridge', [k('c')]: 'Elm Crossing', [k('d')]: 'Fox Run' }
const smp = (peer: string, o: Partial<LinkSample>): LinkSample => ({ ts: NOW - H, peer, source: 'trace', ok: true, route: 'direct', via: [], from: '', to: '', sf: 7, ...o })

function lane(samples: LinkSample[], stored: Neighbor[] = [], over: { sort?: SortKey; sel?: string | null; onSelect?: (k: string | null) => void; onSort?: (s: SortKey) => void } = {}) {
  const rows = buildDirectRows({ samples, stored, resolveKey: (p) => p, nameOf: (key) => names[key] ?? key.slice(0, 4), radioSf: 7, from: NOW - 168 * H, to: NOW, now: NOW, staleMs: 6 * H })
  const qc = new QueryClient()
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <DirectLaneView rows={rows} sel={over.sel ?? null} onSelect={over.onSelect ?? (() => {})} sort={over.sort ?? 'weakest'} onSort={over.onSort ?? (() => {})} now={NOW} from={NOW - 168 * H} to={NOW} radioSf={7} rowActions={() => <button type="button">Trace</button>} toolbar={null} />
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('DirectLaneView', () => {
  it('shows both sides with margin, band word and source', () => {
    lane([smp(k('a'), { rx_snr: 6, tx_snr: 4 })])
    const row = screen.getByRole('listitem')
    expect(within(row).getByText('+13.5 dB')).toBeTruthy()
    expect(within(row).getByText('+11.5 dB')).toBeTruthy()
    expect(within(row).getAllByText(/trace, 1h ago/)).toHaveLength(2)
    expect(within(row).getByRole('img', { name: /Quarry Gate: repeater hears it at \+13.5 dB over the decode limit, solid; it hears the repeater at \+11.5 dB, solid/ })).toBeTruthy()
  })
  it('shows "no reading" for the side nobody measured', () => {
    lane([smp(k('b'), { source: 'neighbours', rx_snr: 2 })])
    const row = screen.getByRole('listitem')
    expect(within(row).getAllByText('no reading').length).toBeGreaterThan(0)
    expect(within(row).getByText(/neighbour table, 1h ago/)).toBeTruthy()
  })
  it('names a margin near the limit and its band', () => {
    lane([smp(k('c'), { rx_snr: -6.3, tx_snr: -5.9 })])
    const row = screen.getByRole('listitem')
    expect(within(row).getAllByText(/marginal/).length).toBeGreaterThan(0)
    expect(within(row).getByText('+1.2 dB')).toBeTruthy()
  })
  it('flags a stale row with the word and still shows its reading', () => {
    lane([smp(k('d'), { rx_snr: 0, ts: NOW - 20 * H })])
    const row = screen.getByRole('listitem')
    expect(within(row).getByText('stale')).toBeTruthy()
    expect(within(row).getByText('+7.5 dB')).toBeTruthy()
  })
  it('says "never heard" for a known neighbour with nothing in range', () => {
    lane([], [{ repeater_key: 'r', neighbor: k('a'), snr: 1, heard_secs_ago: 5, ts: NOW - 500 * H, sf: 7 }])
    expect(screen.getByText('never heard in this range')).toBeTruthy()
  })
  it('shows traces answered over sent', () => {
    lane([smp(k('a'), { rx_snr: 1, tx_snr: 1 }), smp(k('a'), { ok: false, ts: NOW - 2 * H }), smp(k('a'), { rx_snr: 1, tx_snr: 1, ts: NOW - 3 * H })])
    expect(screen.getByText('2/3')).toBeTruthy()
  })
  it('lists the weakest margin first by default', () => {
    lane([smp(k('a'), { rx_snr: 6 }), smp(k('c'), { rx_snr: -6 })])
    const items = screen.getAllByRole('listitem')
    expect(within(items[0]!).getByText('Elm Crossing')).toBeTruthy()
  })
  it('reports a sort choice', () => {
    const onSort = vi.fn()
    lane([smp(k('a'), { rx_snr: 6 })], [], { onSort })
    fireEvent.click(screen.getByRole('radio', { name: 'Name' }))
    expect(onSort).toHaveBeenCalledWith('name')
  })
  it('selects a row from its details button and marks the selected one', () => {
    const onSelect = vi.fn()
    lane([smp(k('a'), { rx_snr: 6 })], [], { onSelect })
    fireEvent.click(screen.getByRole('button', { name: /Details for Quarry Gate/ }))
    expect(onSelect).toHaveBeenCalledWith(k('a'))
  })
  it('marks the selected row pressed', () => {
    lane([smp(k('a'), { rx_snr: 6 })], [], { sel: k('a') })
    expect(screen.getByRole('button', { name: /Details for Quarry Gate/ }).getAttribute('aria-pressed')).toBe('true')
  })
  it('uses no table, so there is nothing to scroll sideways on a phone', () => {
    const { container } = lane([smp(k('a'), { rx_snr: 6 })])
    expect(container.querySelector('table')).toBeNull()
  })
  it('says what to do when there are no neighbours', () => {
    lane([])
    expect(screen.getByText(/No zero-hop neighbour/)).toBeTruthy()
  })
  it('flags a one-sided link in words', () => {
    lane([smp(k('b'), { rx_snr: 8, tx_snr: -6 })])
    expect(screen.getByText('one-sided')).toBeTruthy()
  })
})
