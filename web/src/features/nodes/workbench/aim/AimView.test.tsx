// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setCsrfToken } from '../../../../api/client'
import { ALL_PERMISSIONS, type Contact, type TxState } from '../../../../api/types'
import { StaticAuthProvider } from '../../../../auth/AuthContext'
import { ToastProvider } from '../../../../components/Toast'
import { AimView } from './AimView'

const R = 'ab'.repeat(32)
const X = 'cd'.repeat(32)
const T0 = Date.UTC(2030, 5, 20, 9)

const contact = (key: string, name: string) => ({ public_key: key, name, type: 2 }) as unknown as Contact
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

interface Rig {
  posts: { url: string; body: Record<string, unknown>; at: number }[]
  txReads: number
  tx: TxState
  markers: unknown[]
  live: number
  maxLive: number
}
function stub(): Rig {
  const rig: Rig = { posts: [], txReads: 0, tx: { min_gap_ms: 2000, next_allowed_at: null, queued: 0, estimated_wait_ms: 0, queue_limit_ms: 30_000, busy: false, user_limit_per_minute: 30, user_used: 0 }, markers: [], live: 0, maxLive: 0 }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      const u = String(url)
      if (method === 'POST') {
        const body = JSON.parse(init!.body as string)
        rig.posts.push({ url: u, body, at: Date.now() })
        if (u.endsWith('/diag/trace')) {
          rig.live++
          rig.maxLive = Math.max(rig.maxLive, rig.live)
          await new Promise((r) => setTimeout(r, 1500))
          rig.live--
          return json({ id: rig.posts.length, ok: true, path: body.hops, hash_size: 1, snrs: [0, 1, 3], duration_ms: 1500, sf: 7, route: 'direct' })
        }
        if (u.endsWith('/markers')) {
          const m = { id: 7, public_key: R, at: new Date(Date.now()).toISOString(), kind: body.kind, label: body.label, note: '', readings: body.readings, created_by: null, created_at: '' }
          rig.markers.push(m)
          return json(m, 201)
        }
      }
      if (u.includes('/radio/tx')) {
        rig.txReads++
        return json(rig.tx)
      }
      if (u.includes('/reachability')) return json({ public_key: R, route: 'direct', hops: 0, hash_size: 1, path: [], state: 'answering' })
      if (u.includes('/links')) return json([{ ts: T0 - 3600_000, peer: X, source: 'trace', ok: true, tx_snr: -2, rx_snr: 1, route: 'direct', via: [], from: R, to: X, sf: 7 }])
      if (u.includes('/neighbours')) return json([])
      if (u.includes('/markers')) return json(rig.markers)
      if (u.endsWith('/radio')) return json({ state: { self: { name: 'Sim Radio', sf: 7 } } })
      if (u.includes('/contacts')) return json([contact(R, 'Maple Bluff RPT'), contact(X, 'Mill Creek RPT')])
      return json({})
    }),
  )
  return rig
}

function mount(rig: Rig, path = '/n?view=aim') {
  void rig
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <StaticAuthProvider permissions={ALL_PERMISSIONS}>
          <ToastProvider>
            <AimView contact={contact(R, 'Maple Bluff RPT')} />
          </ToastProvider>
        </StaticAuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const press = (key: string) => act(async () => void fireEvent.keyDown(window, { key, code: key === ' ' ? 'Space' : `Key${key.toUpperCase()}` }))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
  vi.setSystemTime(T0)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  setCsrfToken(undefined)
})

describe('AimView', () => {
  it('opens on the weakest neighbour, not running, with the limits printed and the tone off', async () => {
    const rig = stub()
    mount(rig)
    await advance(100)
    expect(screen.getByRole('dialog', { name: 'Antenna aiming' })).toBeInTheDocument()
    expect(screen.getByLabelText('Link being measured')).toHaveDisplayValue(/Mill Creek RPT/)
    expect(screen.getByText(/Nothing is transmitted until you start/)).toBeInTheDocument()
    expect(screen.getByText(/after 100 traces or 10 minutes/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Tone: OFF/ })).toHaveAttribute('aria-pressed', 'false')
    expect(rig.posts).toHaveLength(0)
  })

  it('space starts the loop; each trace is the neighbour trace, paced, one at a time; space stops it', async () => {
    const rig = stub()
    mount(rig)
    await advance(100)
    await press(' ')
    await advance(60_000)
    const traces = rig.posts.filter((p) => p.url.endsWith('/diag/trace'))
    expect(traces.length).toBeGreaterThanOrEqual(8)
    expect(traces.length).toBeLessThanOrEqual(13)
    expect(traces[0]!.body).toEqual({ hops: ['ab', 'cd', 'ab'], hash_size: 1, target: X, via: [] })
    for (let i = 1; i < traces.length; i++) expect(traces[i]!.at - traces[i - 1]!.at).toBeGreaterThanOrEqual(5000)
    expect(rig.maxLive).toBe(1)
    // The figures are margins over the SF7 limit (-7.5 dB): X heard R at 1 dB, R heard X at 3 dB.
    const [rx, tx] = screen.getAllByText(/^\+\d+\.\d$/, { selector: '[data-figure="margin"]' })
    expect(rx).toHaveTextContent('+10.5')
    expect(tx).toHaveTextContent('+8.5')
    expect(screen.getAllByText('solid', { selector: '[data-figure="band"]' })).toHaveLength(1)
    expect(screen.getAllByText('thin', { selector: '[data-figure="band"]' })).toHaveLength(1)
    expect(screen.getByText(/Replies/).textContent).toMatch(/Replies \d+ \/ \d+/)
    expect(screen.getByText(/Next trace in/)).toBeInTheDocument()
    expect(screen.getByText(/Trace \d+ of 100/)).toBeInTheDocument()
    const n = traces.length
    await press(' ')
    expect(screen.getByText('Stopped by you.')).toBeInTheDocument()
    await advance(60_000)
    expect(rig.posts.filter((p) => p.url.endsWith('/diag/trace'))).toHaveLength(n)
  })

  it('does not send while the radio reports busy', async () => {
    const rig = stub()
    rig.tx = { ...rig.tx, busy: true, estimated_wait_ms: 25_000 }
    mount(rig)
    await advance(100)
    await press(' ')
    await advance(20_000)
    expect(rig.posts).toHaveLength(0)
    expect(screen.getByText(/busy/)).toBeInTheDocument()
  })

  it('stops when the tab is hidden', async () => {
    const rig = stub()
    mount(rig)
    await advance(100)
    await press(' ')
    await advance(1000)
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
    expect(screen.getByText(/tab was hidden/)).toBeInTheDocument()
    const n = rig.posts.length
    await advance(60_000)
    expect(rig.posts).toHaveLength(n)
  })

  it('stops sending when the view is left', async () => {
    const rig = stub()
    const { unmount } = mount(rig)
    await advance(100)
    await press(' ')
    await advance(7000)
    const n = rig.posts.length
    expect(n).toBeGreaterThan(0)
    unmount()
    await advance(120_000)
    expect(rig.posts).toHaveLength(n)
  })

  it('m opens the label form; saving creates an antenna marker with a readings snapshot; the position is listed', async () => {
    const rig = stub()
    mount(rig)
    await advance(100)
    await press(' ')
    await advance(70_000)
    await press(' ')
    await press('m')
    const form = screen.getByRole('form', { name: 'Mark position' })
    const input = within(form).getByLabelText('What changed at this position?')
    fireEvent.change(input, { target: { value: 'bracket, 30 cm higher' } })
    // Typing a space or m in the field must not toggle the loop.
    fireEvent.keyDown(input, { key: ' ' })
    await act(async () => void fireEvent.submit(form))
    await advance(50)
    const post = rig.posts.find((p) => p.url.endsWith('/markers'))!
    expect(post.body).toMatchObject({ kind: 'antenna', label: 'bracket, 30 cm higher' })
    expect(post.body.readings).toMatchObject({ aim: 1, target: X, sf: 7, median_rx_db: 10.5, median_tx_db: 8.5, peak_rx_db: 10.5, peak_tx_db: 8.5, median_weaker_db: 8.5 })
    expect((post.body.readings as { n: number }).n).toBeGreaterThanOrEqual(8)
    await advance(100)
    const list = screen.getByRole('list', { name: 'Marked positions, best first' })
    expect(within(list).getByText('bracket, 30 cm higher')).toBeInTheDocument()
  })

  it('warns when a position has too few readings to rank', async () => {
    const rig = stub()
    mount(rig)
    await advance(100)
    await press(' ')
    await advance(12_000)
    await press(' ')
    await press('m')
    expect(screen.getByRole('alert')).toHaveTextContent(/Fewer than 8 readings/)
  })

  it('reset peak hold clears the peaks but keeps the readings', async () => {
    const rig = stub()
    mount(rig)
    await advance(100)
    await press(' ')
    await advance(8000)
    await press(' ')
    expect(screen.getAllByText('+10.5', { selector: '[data-figure="peak"]' }).length).toBe(1)
    fireEvent.click(screen.getByRole('button', { name: 'Reset peak hold' }))
    expect(screen.getAllByText('—', { selector: '[data-figure="peak"]' })).toHaveLength(2)
    expect(screen.getAllByText(/\+10\.5/, { selector: '[data-figure="margin"]' })).toHaveLength(1)
  })
})
