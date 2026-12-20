// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ALL_PERMISSIONS, type Marker, type Permission } from '../../../api/types'
import { setCsrfToken } from '../../../api/client'
import { StaticAuthProvider } from '../../../auth/AuthContext'
import { ToastProvider } from '../../../components/Toast'
import { CompareBar } from './CompareBar'
import { hourDayGrid } from './heat'
import { HourDayHeatmap } from './HourDayHeatmap'
import { MarkerBar } from './MarkerBar'
import { defaultSetup } from './windows'

const KEY = 'ab'.repeat(32)
const D = 86_400_000
const NOW = Date.UTC(2030, 5, 20, 9)
const marker = (id: number, kind: Marker['kind'], label: string, at: number): Marker => ({ id, public_key: KEY, at: new Date(at).toISOString(), kind, label, note: '', created_by: null, created_at: '' })

function wrap(ui: ReactNode, perms: Permission[] = ALL_PERMISSIONS) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <StaticAuthProvider permissions={perms}>
          <ToastProvider>{ui}</ToastProvider>
        </StaticAuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
  setCsrfToken(undefined)
})

describe('MarkerBar', () => {
  function stub(list: Marker[]) {
    const calls: { method: string; url: string; body?: string }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? 'GET'
        calls.push({ method, url, body: init?.body as string | undefined })
        if (method === 'POST') {
          const b = JSON.parse(init?.body as string)
          list = [...list, { ...marker(9, b.kind, b.label, Date.parse(b.at)), note: b.note }]
          return new Response(JSON.stringify(list[list.length - 1]), { status: 201, headers: { 'Content-Type': 'application/json' } })
        }
        if (method === 'DELETE') {
          list = list.filter((m) => !url.endsWith(`/${m.id}`))
          return new Response(null, { status: 204 })
        }
        return new Response(JSON.stringify(list), { status: 200, headers: { 'Content-Type': 'application/json' } })
      }),
    )
    return calls
  }

  it('lists markers with kind word and tag, and a legend that is not colour alone', async () => {
    stub([marker(3, 'antenna', 'Moved 3 m higher', NOW - 6 * D), marker(4, 'power', 'Power to 14 dBm', NOW - 2 * D)])
    wrap(<MarkerBar contactKey={KEY} />)
    expect((await screen.findAllByText('Moved 3 m higher')).length).toBeGreaterThan(0)
    const legend = screen.getByRole('list', { name: 'Lines on the charts' })
    expect(within(legend).getByText('A3')).toBeInTheDocument()
    expect(within(legend).getByText('P4')).toBeInTheDocument()
    expect(within(legend).getByText('antenna')).toBeInTheDocument()
    expect(within(legend).getByText(/reboot/)).toBeInTheDocument()
  })

  it('creates a marker with the typed label and kind and then reloads the list', async () => {
    setCsrfToken('t')
    const calls = stub([])
    wrap(<MarkerBar contactKey={KEY} />)
    await screen.findByText('No markers yet')
    fireEvent.click(screen.getByRole('button', { name: /Mark event/ }))
    fireEvent.change(await screen.findByLabelText('What happened'), { target: { value: 'Turned the mast 90 degrees' } })
    fireEvent.change(screen.getByLabelText('Kind'), { target: { value: 'config' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add marker' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true))
    const post = calls.find((c) => c.method === 'POST')!
    expect(post.url).toBe(`/api/v1/contacts/${KEY}/markers`)
    expect(JSON.parse(post.body!)).toMatchObject({ label: 'Turned the mast 90 degrees', kind: 'config' })
    expect((await screen.findAllByText('Turned the mast 90 degrees')).length).toBeGreaterThan(0)
  })

  it('refuses an empty label', async () => {
    const calls = stub([])
    wrap(<MarkerBar contactKey={KEY} />)
    await screen.findByText('No markers yet')
    fireEvent.click(screen.getByRole('button', { name: /Mark event/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Add marker' }))
    expect(await screen.findByText('A label is required')).toBeInTheDocument()
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it('asks before deleting', async () => {
    setCsrfToken('t')
    const calls = stub([marker(3, 'antenna', 'Moved', NOW - D)])
    wrap(<MarkerBar contactKey={KEY} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Delete marker A3' }))
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith('/markers/3'))).toBe(true))
  })

  it('a viewer can read markers but sees a disabled Mark event and no edit or delete', async () => {
    stub([marker(3, 'antenna', 'Moved', NOW - D)])
    wrap(<MarkerBar contactKey={KEY} />, ['read'])
    await screen.findAllByText('Moved')
    expect(screen.getByRole('button', { name: /Mark event/ })).toBeDisabled()
    expect(screen.queryByRole('button', { name: /Delete marker/ })).toBeNull()
  })
})

describe('HourDayHeatmap', () => {
  const H = 3_600_000
  const t0 = new Date(2030, 0, 10).getTime() // local midnight, as the component reads days
  const samples = [{ ts: t0 + 14 * H, v: 12 }, { ts: t0 + 15 * H, v: 2 }, { ts: t0 + D + 14 * H, v: -1 }]
  const grid = hourDayGrid(samples, { from: t0, to: t0 + 2 * D })

  it('names the band in each cell label, moves with the arrow keys and offers a table', async () => {
    render(<HourDayHeatmap title="Link margin" grid={grid} kind="margin" unit="dB" markers={[marker(1, 'antenna', 'Moved', t0 + D + 2 * H)]} />)
    const cells = screen.getAllByRole('img').filter((e) => e.getAttribute('aria-label')?.includes(':'))
    expect(cells.some((c) => /12\.0 dB, solid/.test(c.getAttribute('aria-label') ?? ''))).toBe(true)
    expect(cells.some((c) => /2\.0 dB, marginal/.test(c.getAttribute('aria-label') ?? ''))).toBe(true)
    expect(cells.some((c) => /-1\.0 dB, below limit/.test(c.getAttribute('aria-label') ?? ''))).toBe(true)
    expect(cells.some((c) => /no readings/.test(c.getAttribute('aria-label') ?? ''))).toBe(true)
    // One tab stop for the whole grid.
    expect(cells.filter((c) => c.getAttribute('tabindex') === '0')).toHaveLength(1)
    const first = cells.find((c) => c.getAttribute('tabindex') === '0')!
    first.focus()
    fireEvent.keyDown(first, { key: 'ArrowLeft' })
    const now = document.activeElement as Element
    expect(now.getAttribute('aria-label')).not.toBe(first.getAttribute('aria-label'))
    expect(screen.getByText('A1')).toBeInTheDocument()
    expect(screen.getByText(/solid \(10 dB or more\)/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Table view of Link margin/ }))
    const rows = screen.getAllByRole('row')
    expect(rows).toHaveLength(1 + 3)
  })
})

describe('CompareBar same-hours warning', () => {
  it('warns when the windows cover different hours and offers the same-hours comparison', () => {
    const onChange = vi.fn()
    const setup = defaultSetup([marker(1, 'antenna', 'x', NOW - 6 * D)], NOW)
    const win = { a: { from: NOW - 7 * D, to: NOW - 6 * D }, b: { from: NOW - 6 * D, to: NOW } }
    wrap(<CompareBar markers={[marker(1, 'antenna', 'x', NOW - 6 * D)]} setup={setup} onChange={onChange} windows={win} warning={{ mixA: 0.9, mixB: 0.2, differs: true, shared: new Set([9, 10]) }} />)
    expect(screen.getByText(/different hours of day/)).toBeInTheDocument()
    expect(screen.getByText(/90% of A's readings and 20% of B's/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Compare the same hours' }))
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ sameHours: true }))
  })
  it('says nothing when the hours match', () => {
    const setup = defaultSetup([], NOW)
    wrap(<CompareBar markers={[]} setup={setup} onChange={() => {}} windows={null} warning={{ mixA: 0.5, mixB: 0.55, differs: false, shared: new Set() }} />)
    expect(screen.queryByText(/different hours of day/)).toBeNull()
  })
})
