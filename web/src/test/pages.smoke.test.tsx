// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Suspense, type ComponentType } from 'react'
import { StaticAuthProvider } from '../auth/AuthContext'
import { ToastProvider } from '../components/Toast'
import { ALL_PERMISSIONS } from '../api/types'
import { ErrorBoundary } from '../components/ErrorBoundary'

const KEY = 'a1'.repeat(32)
const KEY2 = 'b2'.repeat(32)
const self = { adv_type: 1, tx_power: 20, max_tx_power: 22, public_key: KEY2, lat: 51.5, lon: -0.1, multi_acks: 0, advert_loc_share: false, telemetry_base: 0, telemetry_loc: 0, telemetry_env: 0, manual_add_contacts: false, freq_khz: 869618, bandwidth_hz: 62500, sf: 8, cr: 8, name: 'Base' }
const radioState = { state: 'connected', endpoint: 'tcp://radio:5000', since: '2026-12-10T10:00:00Z', reconnects: 0, self, device: { firmware_ver_code: 9, max_contacts: 350, max_channels: 40, build_date: '1 Dec 2026', model: 'Heltec V3', firmware_version: 'v1.11', client_repeat: false, path_hash_mode: 0 } }
const contact = { public_key: KEY, name: 'Hilltop <b>RPT</b>', type: 2, type_name: 'repeater', flags: 0, out_path_len: 1, out_path: 'cc', last_advert: 1, lat: 51.6, lon: -0.2, lastmod: 1, first_seen: 1765000000, last_seen: 1765360000, on_radio: true, favorite: true, blocked: false, notes: '', last_snr: 6.5, last_rssi: -88, last_hops: 1, has_saved_password: true }
const msg = { id: 3, kind: 'dm', conversation: KEY, direction: 'in', sender_key: KEY, sender_name: 'Hilltop', text: 'hello <script>x</script>', txt_type: 0, sender_timestamp: 1, received_at: 1765360000000, snr: 4, rssi: -90, path_len: 1, path: 'cc', status: 'received', attempt: 0, sent_by_user_id: null, heard_count: 1 }
const run = { id: 4, kind: 'link_test', params: { repeater: KEY, target: 'cc', traces_a: 3, traces_b: 10, spacing_secs: 30, discover_wait_secs: 90, skip_cli: false, no_clock_sync: false, login: true }, status: 'done', user_id: 1, started_at: 1765360000000, finished_at: 1765360600000,
  result: { kind: 'link_test', log: [{ ts: 1, msg: 'finished' }], trace_a: [{ ts: 1, hash_size: 4, path: ['a1a1a1a1'], ok: true, snrs: [5, 6], rtt_ms: 900 }], summary: [{ test: 'A', attempts: 1, successes: 1, hop_stats: [{ index: 0, median: 5, min: 5, max: 5, mean: 5, n: 1 }], rtt_ms: { min: 900, median: 900, max: 900 } }],
    neighbors_before: [{ prefix: 'cc', age_s: 10, snr_db: 3 }], neighbors_after: [], neighbors_change: { added: [], removed: ['cc'], snr_changed: [] }, status_before: { battery_mv: 4000, ts: 1 }, status_after: { battery_mv: 3990, ts: 2 }, status_delta: { battery_mv: -10 }, cli: [{ ts: 1, command: 'ver', reply: 'v1.11' }] } }

function fixture(url: string): unknown {
  const u = new URL(url, 'http://localhost')
  const p = u.pathname.replace('/api/v1', '')
  if (p === '/radio') return { state: radioState, stats: { core: { battery_mv: 4100, uptime_secs: 3600, err_flags: 0, queue_len: 0 }, radio: { noise_floor: -112, last_rssi: -90, last_snr: 5, tx_air_secs: 10, rx_air_secs: 50 } } }
  if (p === '/stats/overview') return { radio: radioState, db_bytes: 1000000, contacts: { repeater: { total: 3, heard_1h: 1, heard_24h: 2, on_radio: 3 } }, messages_24h: { total: 2, dm: 1, channel: 1 }, packets_24h: { ADVERT: 10 }, activity: [{ ts: 1765360000000, count: 4, avg_snr: 3.5 }] }
  if (p === '/radio/samples') return [{ ts: 1765360000000, noise_floor: -112, last_rssi: -90, last_snr: 5, tx_air_secs: 10, rx_air_secs: 50, battery_mv: 4100, data: null }, { ts: 1765360300000, noise_floor: -110, last_rssi: -90, last_snr: 5, tx_air_secs: 12, rx_air_secs: 60, battery_mv: 4100, data: null }]
  if (p === '/radio/advanced') return { tuning: { rx_delay_base: 0, airtime_factor: 1 }, custom_vars: {}, default_flood_scope: '' }
  if (p === '/radio/self-telemetry') return [{ channel: 1, type: 116, name: 'voltage', value: 4.1, unit: 'V' }]
  if (p === '/radio/export' || p.endsWith('/export')) return { hex: 'aa', uri: 'meshcore://aa' }
  if (p === '/contacts') return [contact]
  if (p === `/contacts/${KEY}`) return contact
  if (p === `/contacts/${KEY}/reachability`) return { public_key: KEY, state: 'answering', since: null, last_reply_at: 1765360000000, last_reply_kind: 'status', last_heard_at: 1765360000000, expected_interval_secs: 900, reply_window_secs: 1800, last_advert_at: null, route: 'remote', hops: 1, route_source: 'out_path', out_path_len: 1, out_path: 'cc', hash_size: 1, path: [{ hash: 'cc', key: KEY2, name: 'Ridge RPT', by: 'unique' }], last_hops: 1, path_disagrees: false, has_saved_password: false, clock_skew_secs: 2 }
  if (p.endsWith('/adverts')) return [{ id: 1, public_key: KEY, heard_at: 1765360000000, advert_ts: 1, route_type: 1, path_len: 1, path: 'cc', hash_size: 1, snr: 5, rssi: -90 }]
  if (p.endsWith('/history')) return [{ id: 1, public_key: KEY, ts: 1765360000000, kind: 'status', data: { battery_mv: 4000, noise_floor: -110, last_snr: 4, tx_queue_len: 0 } }]
  if (p === `/contacts/${KEY}/route-segments`) return { public_key: KEY, route: 'remote', source: 'out_path', nodes: [{ role: 'companion', ambiguous: false }, { role: 'relay', key: KEY2, name: 'Ridge RPT', ambiguous: false }, { role: 'repeater', key: KEY, name: 'Hilltop', ambiguous: false }], segments: [{ index: 0, from: { role: 'companion', ambiguous: false }, to: { role: 'relay', key: KEY2, name: 'Ridge RPT', ambiguous: false }, samples: [{ ts: 1765360000000, trace_id: 1, fwd_snr: 5, rev_snr: 4, source: 'trace', sf: 8 }] }, { index: 1, from: { role: 'relay', key: KEY2, name: 'Ridge RPT', ambiguous: false }, to: { role: 'repeater', key: KEY, name: 'Hilltop', ambiguous: false }, samples: [] }] }
  if (p === `/contacts/${KEY}/route-history`) return { public_key: KEY, from: 0, to: 0, changes: 0, routes: [{ route: 'remote', hops: 1, hash_size: 1, path: [{ hash: 'cc', key: KEY2, name: 'Ridge RPT', by: 'unique' }], first_seen: 1765000000000, last_seen: 1765360000000, until: null, heard_hops: 1, heard_count: 3 }] }
  if (p === `/contacts/${KEY}/reached-through`) return { public_key: KEY, nodes: [] }
  if (p.startsWith('/contacts/') && p.endsWith('/links')) return [{ ts: 1765360000000, peer: 'cc', source: 'trace', ok: true, tx_snr: 9.5, rx_snr: 4 }, { ts: 1765360001000, peer: '', source: 'trace', ok: true, tx_snr: 12, rx_snr: 11 }]
  if (p.startsWith('/contacts/') && p.endsWith('/markers')) return [{ id: 3, public_key: KEY, at: '2025-12-10T09:00:00Z', kind: 'antenna', label: 'Antenna moved 3 m higher', note: '', created_by: null, created_at: '2025-12-10T09:01:00Z' }]
  if (p.endsWith('/neighbours')) return [{ repeater_key: KEY, neighbor: 'cc', snr: 4, heard_secs_ago: 30, ts: 1 }]
  if (p === '/channels') return [{ id: 1, name: 'Public', hash: 17, radio_index: 0, muted: false, flood_scope: '', created_at: 1, secret: '8b33', public: true }]
  if (p === '/conversations') return [{ kind: 'dm', conversation: KEY, last_id: 3, last_at: 1765360000000, last_text: 'hello', last_sender: 'Hilltop', count: 1, unread: 1 }]
  if (p === '/messages') return [msg]
  if (p === '/packets') return [{ id: 9, received_at: 1765360000000, snr: 5, rssi: -90, raw: '1100aabb', hash: 'ABCDEF0123456789', route_type: 1, payload_type: 4, path_len: 0, path: '', src_hash: '', dst_hash: '', decrypted: false, summary: 'advert', message_id: null, duplicate: false }]
  if (p === '/diag/traces') return [{ id: 1, ts: 1765360000000, user_id: 1, run_id: null, hash_size: 1, path: ['a1'], ok: true, snrs: [4, 5], duration_ms: 800, error: '' }]
  if (p === '/diag/runs') return [run]
  if (p === '/diag/runs/4') return run
  if (p === '/diag/policy') return { min_spacing_secs: 30, max_traces: 20, allowed_cli: ['clock', 'ver'], running_id: 0 }
  if (p === '/radio/tx') return { min_gap_ms: 30000, next_allowed_at: null, queued: 0, estimated_wait_ms: 0, queue_limit_ms: 120000, busy: false, user_limit_per_minute: 20, user_used: 0 }
  if (p === '/network/repeaters') return [{ id: 'aa', key: KEY, name: 'Hilltop', ambiguous: false, relayed: 5, relayed_1h: 1, relayed_24h: 5, last_relayed: 1765360000000, hops_away: { '1': 5 } }]
  if (p === '/network/echoes') return [{ hash: 'ABCDEF0123456789', packet_id: 9, first_at: 1765360000000, spread_ms: 300, copies: 2, paths: 2, payload_type: 5, summary: 'Public: hello' }]
  if (p === '/network/coverage') return { has_position: true, unplaced: 1, nodes: [{ key: KEY, name: 'Hilltop <b>RPT</b>', type: 'repeater', lat: 45.1, lon: -66, km: 11.1, bearing: 0, count: 2, avg_snr: 6, best_snr: 8, last_at: 1765360000000 }] }
  if (p === '/network/links') return { one_way: 1, links: [{ a: { id: 'ee', name: 'me' }, b: { id: KEY, name: 'Hilltop' }, ab: { snr: 8, count: 1, last_at: 1, sources: ['trace'] }, ba: { snr: -2, count: 1, last_at: 1, sources: ['advert'] }, delta: 10 }] }
  if (p === '/network/collisions') return { repeaters: 2, widths: [1, 2, 3].map((bytes) => ({ bytes, shared: bytes === 1 ? 2 : 0, hops: 4, ambiguous: bytes === 1 ? 2 : 0, unknown: 0, groups: bytes === 1 ? [{ prefix: 'aa', heard: 3, nodes: [{ key: KEY, name: 'Hilltop' }, { key: 'aa', name: 'Other' }] }] : [] })) }
  if (p === '/network/topology') return { nodes: [{ id: KEY, name: 'Hilltop', type: 'repeater', last_seen: 1, resolved: true, degree: 1, relayed: 0 }], edges: [], ambiguous_prefixes: {} }
  if (p === '/admin/users') return [{ id: 1, username: 'admin', email: '', display_name: '', source: 'local', role: 'admin', disabled: false, created_at: 1, last_login_at: 1 }]
  if (p === '/admin/audit') return [{ id: 1, ts: 1765360000000, user_id: 1, actor: 'admin', action: 'auth.login', target: '', detail: { method: 'local' }, ip: '127.0.0.1', outcome: 'ok' }]
  if (p === '/tokens') return []
  if (p === '/integrations') return [{ id: 1, type: 'webhook', name: 'hook', enabled: true, config: { events: ['message.dm'], url: 'https://x', secret: '********' }, created_at: 1, updated_at: 1, last_error: '', last_ok_at: 0 }]
  if (p === '/integrations/events') return { events: ['message.dm'], types: ['webhook', 'apprise', 'mqtt'] }
  if (p === '/') return { name: 'HopLight', version: '0.1.0-alpha.1', commit: '7e8e34be530e70ab3d22eae0faee08154137269c', openapi: '/api/v1/openapi.yaml' }
  if (p === '/auth/config') return { mode: 'local', oidc: true, local: true }
  return {}
}

beforeAll(() => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(fixture(url)), { status: 200, headers: { 'Content-Type': 'application/json' } })))
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} takeRecords() { return [] } })
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  Element.prototype.scrollIntoView = () => {}
})
afterEach(() => vi.clearAllTimers())

async function mount(path: string, pattern: string, load: () => Promise<{ default: ComponentType }>) {
  const { default: Page } = await load()
  const errors: unknown[] = []
  const spy = vi.spyOn(console, 'error').mockImplementation((...a) => errors.push(a))
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[path]}>
        <StaticAuthProvider permissions={ALL_PERMISSIONS}>
          <ToastProvider>
            <ErrorBoundary>
              <Suspense fallback={null}>
                <Routes>
                  <Route path={pattern} element={<Page />} />
                </Routes>
              </Suspense>
            </ErrorBoundary>
          </ToastProvider>
        </StaticAuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
  // Let queries resolve and re-render.
  await new Promise((r) => setTimeout(r, 30))
  await waitFor(() => expect(qc.isFetching()).toBe(0), { timeout: 3000 })
  await new Promise((r) => setTimeout(r, 30))
  expect((document.body.textContent ?? '').length).toBeGreaterThan(40)
  spy.mockRestore()
  expect(screen.queryByText('This view crashed')).toBeNull()
  return errors
}

describe('page smoke tests', () => {
  const pages: [string, string, () => Promise<{ default: ComponentType }>][] = [
    ['/', '/', () => import('../features/overview/OverviewPage')],
    ['/nodes', '/nodes', () => import('../features/nodes/NodesPage')],
    [`/nodes/${KEY}`, '/nodes/:key', () => import('../features/nodes/NodeDetailPage')],
    [`/nodes/${KEY}/path`, '/nodes/:key/:tab', () => import('../features/nodes/NodeDetailPage')],
    [`/nodes/${KEY}/adverts`, '/nodes/:key/:tab', () => import('../features/nodes/NodeDetailPage')],
    [`/nodes/${KEY}/repeater`, '/nodes/:key/:tab', () => import('../features/nodes/NodeDetailPage')],
    [`/nodes/${KEY}/admin`, '/nodes/:key/:tab', () => import('../features/nodes/NodeDetailPage')],
    [`/nodes/${KEY}/overview`, '/nodes/:key/:tab', () => import('../features/nodes/NodeDetailPage')],
    ['/repeaters', '/repeaters', () => import('../features/repeaters/RepeatersPage')],
    ['/health', '/health', () => import('../features/health/HealthPage')],
    ['/health?tab=echoes', '/health', () => import('../features/health/HealthPage')],
    ['/health?tab=antenna', '/health', () => import('../features/health/HealthPage')],
    ['/health?tab=links', '/health', () => import('../features/health/HealthPage')],
    ['/health?tab=hashes', '/health', () => import('../features/health/HealthPage')],
    ['/messages', '/messages', () => import('../features/messages/MessagesPage')],
    [`/messages/dm:${KEY}`, '/messages/:conv', () => import('../features/messages/MessagesPage')],
    ['/messages/ch:1', '/messages/:conv', () => import('../features/messages/MessagesPage')],
    ['/packets', '/packets', () => import('../features/packets/PacketsPage')],
    ['/packets?mode=history', '/packets', () => import('../features/packets/PacketsPage')],
    ['/channels', '/channels', () => import('../features/channels/ChannelsPage')],
    ['/diagnostics', '/diagnostics', () => import('../features/diagnostics/DiagnosticsPage')],
    ['/diagnostics/link-test', '/diagnostics/:tool', () => import('../features/diagnostics/DiagnosticsPage')],
    ['/diagnostics/repeat-trace', '/diagnostics/:tool', () => import('../features/diagnostics/DiagnosticsPage')],
    ['/diagnostics/discover', '/diagnostics/:tool', () => import('../features/diagnostics/DiagnosticsPage')],
    ['/diagnostics/runs', '/diagnostics/:tool', () => import('../features/diagnostics/DiagnosticsPage')],
    ['/diagnostics/runs/4', '/diagnostics/:tool/:id', () => import('../features/diagnostics/DiagnosticsPage')],
    ['/radio', '/radio', () => import('../features/radio/RadioPage')],
    ['/admin/users', '/admin/:tab', () => import('../features/admin/AdminPage')],
    ['/admin/tokens', '/admin/:tab', () => import('../features/admin/AdminPage')],
    ['/admin/integrations', '/admin/:tab', () => import('../features/admin/AdminPage')],
    ['/admin/audit', '/admin/:tab', () => import('../features/admin/AdminPage')],
    ['/account', '/account', () => import('../features/account/AccountPage')],
    ['/about', '/about', () => import('../features/about/AboutPage')],
    ['/login?error=nope', '/login', () => import('../features/login/LoginPage')],
  ]
  it.each(pages)('renders %s without crashing', async (path, pattern, load) => {
    const errors = await mount(path, pattern, load)
    const real = errors.filter((e) => !String((e as unknown[])[0]).includes('width(') && !String((e as unknown[])[0]).includes('act('))
    expect(real.map((e) => String((e as unknown[])[0]).slice(0, 300))).toEqual([])
  })

  it('node detail shows the fetched contact', async () => {
    await mount(`/nodes/${KEY}`, '/nodes/:key', () => import('../features/nodes/NodeDetailPage'))
    expect(screen.getAllByText('Hilltop <b>RPT</b>').length).toBeGreaterThan(0)
  })

  it('repeaters page lists repeaters with their relay count and a manage link', async () => {
    await mount('/repeaters', '/repeaters', () => import('../features/repeaters/RepeatersPage'))
    expect(screen.getAllByText('Hilltop <b>RPT</b>').length).toBeGreaterThan(0)
    expect(screen.getByRole('link', { name: /Manage/ }).getAttribute('href')).toBe(`/nodes/${KEY}/admin`)
  })

  it('workbench tab: connection header first, then the links view with performance figures and every status chart', async () => {
    await mount(`/nodes/${KEY}/admin`, '/nodes/:key/:tab', () => import('../features/nodes/NodeDetailPage'))
    await waitFor(() => expect(screen.getByRole('region', { name: 'Performance' })).toBeTruthy())
    expect(screen.getByRole('tab', { name: 'Workbench' })).toBeTruthy()
    const header = screen.getByRole('region', { name: 'Connection' })
    const perf = screen.getByRole('region', { name: 'Performance' })
    expect(header.compareDocumentPosition(perf) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(header).getByText('Answering')).toBeTruthy()
    expect(within(header).getByText('REMOTE (1 relay)')).toBeTruthy()
    for (const title of ['Noise floor', 'Neighbours heard', 'Repeater hears its neighbours', 'Link to my radio', 'Receive error share', 'Battery', 'Airtime', 'Packets per hour', 'Uptime'])
      expect(screen.getAllByText(title).length).toBeGreaterThan(0)
    expect(screen.getByTestId('remote-lane')).toBeTruthy()
    expect(screen.getAllByRole('link', { name: /Link test/ })[0].getAttribute('href')).toBe(`/diagnostics/link-test?repeater=${KEY}`)
  })

  it.each([
    ['experiment', 'Status reported by the repeater'],
    ['manage', 'Remote CLI'],
  ])('workbench ?view=%s keeps its cards reachable under the header', async (view, card) => {
    await mount(`/nodes/${KEY}/admin?view=${view}`, '/nodes/:key/:tab', () => import('../features/nodes/NodeDetailPage'))
    expect(screen.getByRole('region', { name: 'Connection' })).toBeTruthy()
    expect(screen.getByRole('region', { name: card })).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Performance' })).toBeNull()
  })

  it('workbench manage view holds login, owner, CLI and access list', async () => {
    await mount(`/nodes/${KEY}/admin?view=manage`, '/nodes/:key/:tab', () => import('../features/nodes/NodeDetailPage'))
    for (const name of ['Admin login', 'Remote CLI']) expect(screen.getByRole('region', { name })).toBeTruthy()
    expect(document.body.textContent).toMatch(/Access list|ACL/i)
  })

  it('run detail shows the report', async () => {
    await mount('/diagnostics/runs/4', '/diagnostics/:tool/:id', () => import('../features/diagnostics/DiagnosticsPage'))
    expect(screen.getAllByText(/v1\.11/).length).toBeGreaterThan(0)
  })

  it('renders mesh strings as text, never markup', async () => {
    await mount('/nodes', '/nodes', () => import('../features/nodes/NodesPage'))
    expect(document.querySelector('b')).toBeNull()
    expect(screen.getAllByText('Hilltop <b>RPT</b>').length).toBeGreaterThan(0)
  })
})
