// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import type { HopNode, HopSegment, ReachedNode, RouteHistory, RouteSegments } from '../../../api/remoteTypes'
import type { PathHop, Reachability } from '../../../api/types'
import { RemoteLaneView, type RemoteLaneViewProps } from './RemoteLane'

const DAY = 86_400_000
const NOW = 1_800_000_000_000
const R = 'c0'.repeat(32)
const LOW = 'a1'.repeat(32)
const TALL = 'b2'.repeat(32)
const DUNE = 'd4'.repeat(32)

const hop = (key: string, name: string, extra: Partial<PathHop> = {}): PathHop => ({ hash: key.slice(0, 2), key, name, by: 'unique', ...extra })

function reach(over: Partial<Reachability> = {}): Reachability {
  return {
    public_key: R, state: 'answering', since: null, last_reply_at: NOW, last_heard_at: NOW, expected_interval_secs: null, reply_window_secs: 3600,
    last_advert_at: null, route: 'remote', hops: 2, route_source: 'out_path', out_path_len: 2, out_path: 'a1b2', hash_size: 1, path: [hop(LOW, 'Low Pass RPT'), hop(TALL, 'Tall Pine RPT')],
    last_hops: 2, path_disagrees: false, has_saved_password: false, clock_skew_secs: null, attempts_since_reply: 0, last_attempt_at: null, ...over,
  }
}

const node = (role: HopNode['role'], key?: string, name?: string): HopNode => ({ role, key, name, ambiguous: false })
const nodes = [node('companion'), node('relay', LOW, 'Low Pass RPT'), node('relay', TALL, 'Tall Pine RPT'), node('repeater', R, 'Cedar Gap RPT')]
const sample = (ts: number, fwd: number | null, rev: number | null) => ({ ts, trace_id: ts, fwd_snr: fwd, rev_snr: rev, source: 'trace' as const, sf: 7 })
const seg = (index: number, samples: ReturnType<typeof sample>[]): HopSegment => ({ index, from: nodes[index], to: nodes[index + 1], samples })
const segments: RouteSegments = {
  public_key: R, route: 'remote', source: 'out_path', nodes,
  segments: [
    seg(0, [sample(NOW - 3 * DAY, 4.5, 5), sample(NOW - DAY, 5, 5.25)]),
    seg(1, [sample(NOW - DAY, 3, 2.5)]),
    seg(2, [sample(NOW - 2 * DAY, 1, 0.5), sample(NOW - DAY, 1.25, 0.75)]),
  ],
}
const history: RouteHistory = {
  public_key: R, from: 0, to: 0, changes: 1,
  routes: [
    { route: 'remote', hops: 2, hash_size: 1, path: [hop(LOW, 'Low Pass RPT'), hop(DUNE, 'Dune Top RPT')], first_seen: NOW - 12 * DAY, last_seen: NOW - 4 * DAY, until: NOW - 4 * DAY, heard_hops: 2, heard_count: 9 },
    { route: 'remote', hops: 2, hash_size: 1, path: [hop(LOW, 'Low Pass RPT'), hop(TALL, 'Tall Pine RPT')], first_seen: NOW - 4 * DAY, last_seen: NOW, until: null, heard_hops: 2, heard_count: 7 },
  ],
}
const reachedNode = (key: string, name: string, over: Partial<ReachedNode> = {}): ReachedNode => ({
  key, name, type: 2, last_seen: NOW - 3_600_000, count: 3, ambiguous: false,
  via: [{ evidence: 'advert', position: 1, of: 2, count: 3, last_seen: NOW - 3_600_000, ambiguous: false }], ...over,
})

function props(over: Partial<RemoteLaneViewProps> = {}): RemoteLaneViewProps {
  return {
    reach: reach(), contactName: 'Cedar Gap RPT', selfName: 'Sim Radio', sf: 7, limitDb: -7.5, links: [], segments, history,
    reached: { public_key: R, nodes: [reachedNode(DUNE, 'Dune Top RPT')] },
    q: { segments: { loading: false }, history: { loading: false }, reached: { loading: false } },
    from: NOW - 7 * DAY, to: NOW, rangeLabel: 'last 7 days', vertical: false, reduceMotion: false, now: NOW, ...over,
  }
}
const view = (over: Partial<RemoteLaneViewProps> = {}) =>
  render(
    <MemoryRouter>
      <RemoteLaneView {...props(over)} />
    </MemoryRouter>,
  )

describe('RemoteLane, remote route', () => {
  it('has its own heading and an explanation that it crosses relays and what the Direct lane holds', () => {
    view()
    expect(screen.getByRole('heading', { level: 2, name: /Remote/ })).toBeInTheDocument()
    expect(screen.getByText(/crosses at least one relay/)).toBeInTheDocument()
    expect(screen.getByText(/is in the Direct lane/)).toBeInTheDocument()
  })
  it('draws the route hop by hop with both directions on every hop, relays linking to their pages', () => {
    const { container } = view()
    const strip = within(container.querySelector('[data-block="remote-route"]') as HTMLElement)
    expect(container.querySelectorAll('[data-block="remote-route"] [data-segment]')).toHaveLength(3)
    expect(strip.queryByText(/unknown: no reading for this hop/)).not.toBeInTheDocument()
    expect(strip.getByRole('link', { name: 'Open Low Pass RPT' }).getAttribute('href')).toBe(`/nodes/${LOW}`)
    expect(strip.getByRole('link', { name: 'Open Tall Pine RPT' }).getAttribute('href')).toBe(`/nodes/${TALL}`)
    expect(container.querySelector('[data-block="remote-route"] [data-segment="0"]')?.textContent).toMatch(/→ \+5\.0 dB\s+margin \+12\.5/)
    expect(container.querySelector('[data-block="remote-route"] [data-segment="0"]')?.textContent).toMatch(/← \+5\.3 dB/)
  })
  it('marks an ambiguous relay with a question mark and explains it', () => {
    const r = reach({ path: [hop(LOW, 'Low Pass RPT'), hop(TALL, 'Tall Pine RPT', { candidates: [{ key: TALL, name: 'Tall Pine RPT' }, { key: 'b2ff', name: 'Pine Ridge RPT' }] })] })
    view({ reach: r })
    expect(screen.getByText('Tall Pine RPT ?')).toBeInTheDocument()
  })
  it('route history: counts the changes, marks each, lists the relays of every route', () => {
    const { container } = view()
    expect(screen.getByText('1 route change in this range')).toBeInTheDocument()
    expect(container.querySelectorAll('[data-change]')).toHaveLength(1)
    expect(screen.getByText('Route A: Low Pass RPT → Dune Top RPT')).toBeInTheDocument()
    expect(screen.getByText('Route B: Low Pass RPT → Tall Pine RPT')).toBeInTheDocument()
    expect(screen.getByText('in use now')).toBeInTheDocument()
  })
  it('route history says when nothing is on record', () => {
    view({ history: { ...history, changes: 0, routes: [] } })
    expect(screen.getByTestId('history-empty')).toHaveTextContent(/No stored route is on record/)
  })
  it('SNR per hop: one panel per hop, each with the decode limit, both directions named in words', () => {
    const { container } = view()
    expect(container.querySelectorAll('[data-panel]')).toHaveLength(3)
    expect(screen.getAllByTestId('decode-limit')).toHaveLength(3)
    expect(screen.getByText('Hop 1: My radio → Low Pass RPT')).toBeInTheDocument()
    expect(screen.getByText('Hop 3: Tall Pine RPT → Cedar Gap RPT')).toBeInTheDocument()
    expect(screen.getAllByText(/decode limit -7\.5 dB/).length).toBeGreaterThan(0)
    expect(screen.getByText(/→ \+5\.0 dB, margin \+12\.5/)).toBeInTheDocument()
  })
  it('a hop no trace covered says so instead of drawing zero', () => {
    const none: RouteSegments = { ...segments, segments: [segments.segments[0], { ...segments.segments[1], samples: [] }, segments.segments[2]] }
    view({ segments: none })
    expect(screen.getAllByTestId('no-coverage')).toHaveLength(1)
    expect(screen.getAllByText('→ no reading').length).toBeGreaterThan(0)
  })
  it('the table view shows the same readings without a chart', () => {
    const { container } = view()
    fireEvent.click(screen.getByRole('button', { name: 'Show as table' }))
    const t = screen.getByTestId('hop-table')
    expect(container.querySelectorAll('[data-panel]')).toHaveLength(0)
    expect(within(t).getAllByRole('row')).toHaveLength(1 + 5) // header and five readings
    expect(within(t).getAllByText(/margin \+12\.5/).length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'Show charts' })).toHaveAttribute('aria-pressed', 'true')
  })
  it('without a decode limit it draws no limit line and shows no margin', () => {
    view({ limitDb: null, sf: null, segments: { ...segments, segments: segments.segments.map((s) => ({ ...s, samples: s.samples.map((p) => ({ ...p, sf: null })) })) } })
    expect(screen.queryByTestId('decode-limit')).not.toBeInTheDocument()
    expect(screen.queryByText(/margin [+-]\d/)).not.toBeInTheDocument()
    expect(screen.getAllByText(/no decode limit/).length).toBeGreaterThan(0)
  })
})

describe('RemoteLane, other routes', () => {
  it('direct: says so and shows only the reached-through block', () => {
    const { container } = view({ reach: reach({ route: 'direct', hops: 0, path: [], out_path_len: 0, out_path: '' }), segments: undefined, history: undefined })
    expect(screen.getByTestId('direct-note')).toHaveTextContent(/route to this repeater is direct/)
    expect(container.querySelector('[data-block="remote-route"]')).toBeNull()
    expect(container.querySelector('[data-block="remote-history"]')).toBeNull()
    expect(container.querySelector('[data-block="remote-snr"]')).toBeNull()
    expect(container.querySelector('[data-block="remote-reached"]')).not.toBeNull()
  })
  it('unknown route: explains that packets are flooded and draws no strip', () => {
    const { container } = view({ reach: reach({ route: 'unknown', hops: null, path: [], out_path_len: -1, route_source: '' }) })
    expect(screen.getByTestId('route-unknown')).toHaveTextContent(/no stored route/)
    expect(container.querySelector('[data-segment]')).toBeNull()
  })
  it('a failed or loading block does not take the others down', () => {
    view({ history: undefined, reached: undefined, q: { segments: { loading: false }, history: { loading: true }, reached: { loading: false, error: new Error('boom') } } })
    expect(screen.getByRole('status', { name: 'Loading route history' })).toBeInTheDocument()
    expect(screen.getByText(/Could not load reached through this repeater/)).toBeInTheDocument()
    expect(screen.getByText('Hop 1: My radio → Low Pass RPT')).toBeInTheDocument()
  })
})

describe('Reached through this repeater', () => {
  it('lists each node with its page link, its hop position in words and when it was last seen', () => {
    view({ reached: { public_key: R, nodes: [reachedNode(DUNE, 'Dune Top RPT'), reachedNode('e5'.repeat(32), 'Salt Flat RPT', { via: [{ evidence: 'out_path', position: 2, of: 3, count: 1, last_seen: NOW - 5 * 60_000, ambiguous: false }], last_seen: NOW - 5 * 60_000 })] } })
    const list = screen.getByRole('list', { name: 'Nodes reached through this repeater' })
    expect(within(list).getByRole('link', { name: 'Dune Top RPT' }).getAttribute('href')).toBe(`/nodes/${DUNE}`)
    expect(within(list).getByText('relay 1 of 2 in its adverts, heard 3 times')).toBeInTheDocument()
    expect(within(list).getByText("relay 2 of 3 on my radio's stored route to it")).toBeInTheDocument()
    expect(within(list).getByText('last seen 1h ago')).toBeInTheDocument()
  })
  it('marks an ambiguous node in words, not by colour alone', () => {
    view({ reached: { public_key: R, nodes: [reachedNode(DUNE, 'Dune Top RPT', { ambiguous: true, via: [{ evidence: 'advert', position: 1, of: 1, count: 1, last_seen: NOW, ambiguous: true }] })] } })
    expect(screen.getByText('not certain')).toBeInTheDocument()
    expect(screen.getByText(/the hop hash also fits another repeater/)).toBeInTheDocument()
  })
  it('shows the first eight and the rest on request', () => {
    const many = Array.from({ length: 11 }, (_, i) => reachedNode(String(i).padStart(2, '0').repeat(32), `Node ${i}`))
    view({ reached: { public_key: R, nodes: many } })
    expect(screen.getAllByRole('listitem').filter((li) => li.hasAttribute('data-reached'))).toHaveLength(8)
    fireEvent.click(screen.getByRole('button', { name: 'Show all 11' }))
    expect(screen.getAllByRole('listitem').filter((li) => li.hasAttribute('data-reached'))).toHaveLength(11)
  })
  it('says what it looked at when nothing matches', () => {
    view({ reached: { public_key: R, nodes: [] } })
    expect(screen.getByTestId('reached-empty')).toHaveTextContent(/No node was seen reaching through this repeater/)
  })
})
