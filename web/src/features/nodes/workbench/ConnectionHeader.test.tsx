// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'
import { StaticAuthProvider } from '../../../auth/AuthContext'
import { ToastProvider } from '../../../components/Toast'
import { ALL_PERMISSIONS, type Contact, type LinkSample, type Permission, type PathHop, type Reachability } from '../../../api/types'
import { ConnectionHeaderView, type HeaderViewProps } from './ConnectionHeader'
import { PaceMeter, paceText, remainingMs } from './PaceMeter'
import { tracePath } from './ActionBar'
import { keyFigures } from './KeyFigures'

const NOW = 1_800_000_000_000
const MIN = 60_000
const H = 3_600_000
const R = 'a1'.repeat(32)
const R1 = '7a'.repeat(32)
const R2 = 'c3'.repeat(32)

const contact = { public_key: R, name: 'Pine Hill RPT', type: 2, last_snr: 3.1, last_seen: (NOW - 6 * MIN) / 1000, has_saved_password: false } as unknown as Contact

function reach(over: Partial<Reachability> = {}): Reachability {
  return {
    public_key: R, state: 'answering', since: null, last_reply_at: NOW - 2 * MIN, last_reply_kind: 'status', last_heard_at: NOW - MIN, expected_interval_secs: 900, reply_window_secs: 1800,
    last_advert_at: null, route: 'direct', hops: 0, route_source: 'out_path', out_path_len: 0, out_path: '', hash_size: 1, path: [], last_hops: 0, path_disagrees: false,
    has_saved_password: false, clock_skew_secs: null, attempts_since_reply: 0, last_attempt_at: null, ...over,
  }
}
const hop = (key: string, name: string): PathHop => ({ hash: key.slice(0, 2), key, name, by: 'unique' })
const direct: LinkSample = { ts: NOW - 3 * MIN, peer: '', source: 'trace', ok: true, route: 'direct', via: [], from: 'companion', to: R, rx_snr: 3.4, tx_snr: 5.1, sf: null }

function view(over: Partial<HeaderViewProps> = {}, perms: Permission[] = ALL_PERMISSIONS) {
  const props: HeaderViewProps = {
    contact, reach: reach(), links: [direct], selfName: 'Sim Radio', sf: 8, limitDb: -10, loggedIn: false, fetchedAt: NOW, fetchFailed: false, pacingFetchedAt: NOW,
    inFlight: { active: false, startedAt: null, failed: false }, statusAt: null, vertical: false, reduceMotion: false, now: NOW, ...over,
  }
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <StaticAuthProvider permissions={perms}>
          <ToastProvider>
            <ConnectionHeaderView {...props} />
          </ToastProvider>
        </StaticAuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('reachability states', () => {
  it('answering', () => {
    view()
    expect(screen.getByText('Answering')).toBeInTheDocument()
    expect(screen.getByText(/Last reply 2m ago \(status\)/)).toBeInTheDocument()
  })
  it('heard but not answering', () => {
    view({ reach: reach({ state: 'heard_not_answering', last_reply_at: NOW - 3 * H, last_heard_at: NOW - 14 * MIN }) })
    expect(screen.getByText('Heard but not answering')).toBeInTheDocument()
    expect(screen.getByText(/last heard 14m ago/)).toBeInTheDocument()
  })
  it('silent since', () => {
    view({ reach: reach({ state: 'silent', since: NOW - 52 * H, last_reply_at: NOW - 53 * H }) })
    expect(screen.getByText('Silent since 2d 4h')).toBeInTheDocument()
  })
  it('never replied', () => {
    view({ reach: reach({ state: 'never_replied', last_reply_at: null, last_reply_kind: undefined }) })
    expect(screen.getByText('Never replied')).toBeInTheDocument()
    expect(screen.getByText(/No reply to a request has been recorded/)).toBeInTheDocument()
  })
  it('every state has an icon next to the words', () => {
    for (const state of ['answering', 'heard_not_answering', 'silent', 'never_replied'] as const) {
      const { container, unmount } = view({ reach: reach({ state }) })
      const chip = container.querySelector(`[data-state="${state}"] span.inline-flex`)
      expect(chip?.querySelector('svg')).not.toBeNull()
      expect(chip?.textContent?.length).toBeGreaterThan(5)
      unmount()
    }
  })
  it('dims and says so when the server data is old or failed to refresh', () => {
    const { container } = view({ fetchFailed: true, fetchedAt: NOW - 20 * MIN })
    expect(container.querySelector('[data-stale="true"]')).not.toBeNull()
    expect(screen.getByText(/could not refresh/)).toBeInTheDocument()
  })
  it('is not dimmed when current', () => {
    const { container } = view()
    expect(container.querySelector('[data-state][data-stale]')).toBeNull()
  })
})

describe('route', () => {
  it('direct: badge DIRECT, two nodes, both directions with margin', () => {
    const { container } = view()
    expect(screen.getByText('DIRECT')).toBeInTheDocument()
    expect(container.querySelectorAll('[data-segment]')).toHaveLength(1)
    expect(screen.getByText(/→ \+3\.4 dB\s+margin \+13\.4/)).toBeInTheDocument()
    expect(screen.getByText(/← \+5\.1 dB\s+margin \+15\.1/)).toBeInTheDocument()
    expect(screen.getByText(/trace, 3m ago · ✓ solid/)).toBeInTheDocument()
  })
  it('remote: badge counts relays, every relay links to its node page, unknown hops say unknown', () => {
    const { container } = view({
      reach: reach({ route: 'remote', hops: 2, path: [hop(R1, 'Lighthouse RPT'), hop(R2, 'Ridge RPT')], path_disagrees: true, out_path_len: 2, last_hops: 3 }),
      links: [{ ...direct, peer: R2, route: 'remote', via: [R1, R2], from: R2, rx_snr: -1.5, tx_snr: 0.2 }],
    })
    expect(screen.getByText('REMOTE (2 relays)')).toBeInTheDocument()
    expect(container.querySelectorAll('[data-segment]')).toHaveLength(3)
    expect(screen.getByRole('link', { name: 'Open Lighthouse RPT' }).getAttribute('href')).toBe(`/nodes/${R1}`)
    expect(screen.getByRole('link', { name: 'Open Ridge RPT' }).getAttribute('href')).toBe(`/nodes/${R2}`)
    expect(screen.getAllByText(/unknown: no reading for this hop/)).toHaveLength(2)
    expect(screen.getByText(/→ -1\.5 dB\s+margin \+8\.5/)).toBeInTheDocument()
    const alert = screen.getByTestId('path-mismatch')
    expect(alert).toHaveTextContent(/stored route has 2 relays but the last packet from this node arrived with 3 hops/)
    expect(within(alert).getByRole('link').getAttribute('href')).toBe(`/nodes/${R}/path`)
  })
  it('remote with per-segment readings: the earlier hops show numbers too', () => {
    const node = (role: 'companion' | 'relay' | 'repeater') => ({ role, ambiguous: false })
    const sample = (fwd: number, rev: number) => ({ ts: NOW - 5 * MIN, trace_id: 1, fwd_snr: fwd, rev_snr: rev, source: 'trace' as const, sf: 8 })
    const seg = (index: number, fwd: number, rev: number) => ({ index, from: node('relay'), to: node('relay'), samples: [sample(fwd, rev)] })
    const { container } = view({
      reach: reach({ route: 'remote', hops: 2, path: [hop(R1, 'Lighthouse RPT'), hop(R2, 'Ridge RPT')], out_path_len: 2, last_hops: 2 }),
      links: [],
      segments: { public_key: R, route: 'remote', source: 'out_path', nodes: [node('companion'), node('relay'), node('relay'), node('repeater')], segments: [seg(0, 4.75, 5.25), seg(1, 3, 2.5), seg(2, 1.25, 0.75)] },
    })
    expect(screen.queryByText(/unknown: no reading for this hop/)).not.toBeInTheDocument()
    expect(container.querySelector('[data-segment="0"]')?.textContent).toMatch(/→ \+4\.8 dB\s+margin \+14\.8/)
    expect(container.querySelector('[data-segment="1"]')?.textContent).toMatch(/← \+2\.5 dB/)
  })
  it('unknown route: badge ROUTE UNKNOWN and no number anywhere on the strip', () => {
    const { container } = view({ reach: reach({ route: 'unknown', hops: null, out_path_len: -1, last_hops: null }) })
    expect(screen.getByText('ROUTE UNKNOWN')).toBeInTheDocument()
    expect(container.querySelector('[data-segment]')?.getAttribute('data-band')).toBe('none')
    expect(container.querySelector('[data-segment]')?.textContent).not.toMatch(/\d dB/)
  })
  it('a segment without readings is unknown, never zero', () => {
    const { container } = view({ links: [] })
    const t = container.querySelector('[data-segment]')?.textContent ?? ''
    expect(t).toContain('→ unknown')
    expect(t).toContain('← unknown')
    expect(t).not.toMatch(/\b0(\.0)? dB/)
  })
  it('uses the vertical layout on a phone', () => {
    const { container } = view({ vertical: true })
    expect(container.querySelector('[data-orientation="vertical"]')).not.toBeNull()
  })
})

describe('in-flight request', () => {
  it('animates a packet and says it is waiting', () => {
    view({ inFlight: { active: true, startedAt: NOW - 12_000, failed: false, what: 'status request' } })
    expect(screen.getByTestId('packet')).toBeInTheDocument()
    expect(screen.getByText(/Waiting for the status request to come back, 12 s/)).toBeInTheDocument()
  })
  it('respects reduced motion: text only', () => {
    view({ reduceMotion: true, inFlight: { active: true, startedAt: NOW - 12_000, failed: false, what: 'trace' } })
    expect(screen.queryByTestId('packet')).toBeNull()
    expect(screen.getByText(/Waiting for the trace to come back, 12 s/)).toBeInTheDocument()
  })
  it('marks a request that did not return', () => {
    view({ inFlight: { active: false, startedAt: NOW - 30_000, failed: true, what: 'status request' } })
    expect(screen.getByText(/The last status request did not return/)).toBeInTheDocument()
    expect(screen.getAllByText(/did not return/).length).toBeGreaterThan(1)
    expect(screen.queryByTestId('packet')).toBeNull()
  })
})

describe('actions', () => {
  it('enables status and trace and links the link test with the repeater preselected', () => {
    view()
    expect(screen.getByRole('button', { name: 'Request status' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Trace' })).toBeEnabled()
    expect(screen.getAllByRole('link', { name: /Link test/ })[0].getAttribute('href')).toBe(`/diagnostics/link-test?repeater=${R}`)
  })
  it('clock sync is disabled until logged in, and says why', () => {
    view()
    expect(screen.getAllByRole('button', { name: 'Clock sync' })[0]).toBeDisabled()
    expect(screen.getByText(/Clock sync: log in first/)).toBeInTheDocument()
  })
  it('clock sync is enabled when logged in as admin', () => {
    view({ loggedIn: true })
    expect(screen.getAllByRole('button', { name: 'Clock sync' })[0]).toBeEnabled()
  })
  it('without the diagnose permission status and trace are disabled and the line names the permission', () => {
    view({}, ['read'])
    expect(screen.getByRole('button', { name: 'Request status' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Trace' })).toBeDisabled()
    expect(screen.getByText(/Request status and Trace: Requires the "network:diagnose" permission/)).toBeInTheDocument()
  })
  it('trace is disabled when the route is unknown', () => {
    view({ reach: reach({ route: 'unknown', hops: null, out_path_len: -1 }) })
    expect(screen.getByRole('button', { name: 'Trace' })).toBeDisabled()
    expect(screen.getByText(/Trace: the route is unknown/)).toBeInTheDocument()
  })
  it('keeps the links that used to sit on the page: trace tool, discovery, network links', () => {
    view()
    expect(screen.getByRole('link', { name: /Trace tool/ }).getAttribute('href')).toBe(`/diagnostics?hops=${R.slice(0, 8)}`)
    expect(screen.getByRole('link', { name: /Neighbour discovery/ }).getAttribute('href')).toBe('/diagnostics/discover')
    expect(screen.getByRole('link', { name: /Network links/ }).getAttribute('href')).toBe('/health?tab=links')
  })
})

describe('tracePath', () => {
  it('direct: just the repeater hash', () => expect(tracePath(reach())).toEqual({ hops: ['a1'], hashSize: 1 }))
  it('remote: out through the relays and back the same way', () => {
    expect(tracePath(reach({ route: 'remote', hops: 2, path: [hop(R1, 'a'), hop(R2, 'b')] }))).toEqual({ hops: ['7a', 'c3', 'a1', 'c3', '7a'], hashSize: 1 })
  })
  it('a 3-byte path hash is traced with 4-byte hashes, the next size a trace can carry', () => {
    expect(tracePath(reach({ hash_size: 3 }))).toEqual({ hops: ['a1'.repeat(4)], hashSize: 4 })
    const relay = (key: string): PathHop => ({ hash: key.slice(0, 6), key, by: 'unique' })
    expect(tracePath(reach({ hash_size: 3, route: 'remote', hops: 1, path: [relay(R1)] }))).toEqual({ hops: ['7a'.repeat(4), 'a1'.repeat(4), '7a'.repeat(4)], hashSize: 4 })
  })
  it('null for a 3-byte route whose relay is not identified, since its 3-byte hash cannot be widened', () => {
    expect(tracePath(reach({ hash_size: 3, route: 'remote', hops: 1, path: [{ hash: '7a7a7a', by: 'unknown' }] }))).toBeNull()
  })
  it('null when the route or a relay hash is unknown', () => {
    expect(tracePath(reach({ route: 'unknown' }))).toBeNull()
    expect(tracePath(reach({ route: 'remote', hops: 2, path: [hop(R1, 'a')] }))).toBeNull()
  })
})

describe('pacing', () => {
  const p = { next_slot_in_ms: 11_000, queued: 1, user_remaining_this_minute: 17, min_spacing_secs: 30 }
  it('counts down from when the figure was fetched', () => {
    expect(remainingMs(p, 1000, 4000)).toBe(8000)
    expect(remainingMs(p, 1000, 99_000)).toBe(0)
  })
  it('text', () => {
    expect(paceText(p, 8000)).toBe('Next transmit in 8 s, 1 ahead in the queue')
    expect(paceText({ ...p, queued: 0 }, 0)).toBe('Ready to transmit')
  })
  it('renders nothing when the server does not report pacing', () => {
    const { container } = render(<PaceMeter pacing={undefined} fetchedAt={NOW} />)
    expect(container).toBeEmptyDOMElement()
  })
  it('shows in the header when present', () => {
    view({ pacing: { ...p, next_slot_in_ms: 0, queued: 0 } })
    expect(screen.getByText('Ready to transmit')).toBeInTheDocument()
    expect(screen.getByText('min spacing 30 s')).toBeInTheDocument()
  })
})

describe('key figures', () => {
  const status = { noise_floor: -112, uptime_secs: 3 * 86400, battery_mv: 4100 } as never
  it('lists each figure with source and age, last SNR only when direct', () => {
    const f = keyFigures({ reach: reach(), status, statusAt: NOW - 5 * MIN, lastSnr: 3.1, lastSeenMs: NOW - 6 * MIN, now: NOW })
    expect(f.map((x) => x.id)).toEqual(['noise', 'snr', 'uptime', 'battery'])
    expect(f[0]).toMatchObject({ value: '-112 dBm', source: 'status reply', stale: false })
    const remote = keyFigures({ reach: reach({ route: 'remote', hops: 1 }), status, statusAt: NOW, lastSnr: 3.1, lastSeenMs: NOW, now: NOW })
    expect(remote.map((x) => x.id)).not.toContain('snr')
  })
  it('flags old readings and leaves out absent ones instead of showing zero', () => {
    const f = keyFigures({ reach: reach(), status, statusAt: NOW - 5 * H, lastSnr: null, lastSeenMs: null, now: NOW })
    expect(f.every((x) => x.stale)).toBe(true)
    expect(f.map((x) => x.id)).not.toContain('snr')
    expect(keyFigures({ reach: reach(), status: undefined, statusAt: null, lastSnr: null, lastSeenMs: null, now: NOW })).toEqual([])
  })
  it('clock skew with its direction', () => {
    const f = keyFigures({ reach: reach({ clock_skew_secs: -125, clock_status: 'drift' }), statusAt: null, lastSnr: null, lastSeenMs: null, now: NOW })
    expect(f[0]).toMatchObject({ id: 'skew', value: '2m 5s behind' })
  })
  it('renders dimmed figures with the word old', () => {
    const { container } = view({ status, statusAt: NOW - 5 * H })
    expect(container.querySelector('[data-figure="noise"][data-stale="true"]')).not.toBeNull()
    expect(container.querySelector('[data-figure="noise"]')?.textContent).toContain('old')
  })
})
