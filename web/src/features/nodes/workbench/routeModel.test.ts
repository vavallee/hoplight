// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { HopNode, HopSample, RouteSegments } from '../../../api/remoteTypes'
import type { LinkSample, PathHop, Reachability } from '../../../api/types'
import { buildRouteModel } from './routeModel'

const R = 'a1'.repeat(32)
const RELAY1 = '7a'.repeat(32)
const RELAY2 = 'c3'.repeat(32)
const NOW = 1_800_000_000_000

function reach(over: Partial<Reachability>): Reachability {
  return {
    public_key: R, state: 'answering', since: null, last_reply_at: NOW, last_heard_at: NOW, expected_interval_secs: null, reply_window_secs: 3600,
    last_advert_at: null, route: 'direct', hops: 0, route_source: 'out_path', out_path_len: 0, out_path: '', hash_size: 1, path: [], last_hops: 0,
    path_disagrees: false, has_saved_password: false, clock_skew_secs: null, attempts_since_reply: 0, last_attempt_at: null, ...over,
  }
}
const hop = (key: string, name: string): PathHop => ({ hash: key.slice(0, 2), key, name, by: 'unique' })
function sample(over: Partial<LinkSample>): LinkSample {
  return { ts: NOW - 3 * 60_000, peer: '', source: 'trace', ok: true, route: 'direct', via: [], from: 'companion', to: R, sf: null, ...over }
}
const base = { selfName: 'My radio', sf: 8, limitDb: -10, targetName: 'Pine Hill RPT' }

describe('buildRouteModel', () => {
  it('direct: two nodes, one segment, both directions with margin against the limit', () => {
    const m = buildRouteModel({ ...base, reach: reach({}), links: [sample({ rx_snr: 3.4, tx_snr: 5.1 })] })
    expect(m.kind).toBe('direct')
    expect(m.badge).toBe('DIRECT')
    expect(m.nodes.map((n) => n.label)).toEqual(['My radio', 'Pine Hill RPT'])
    expect(m.segments).toHaveLength(1)
    const s = m.segments[0]
    // rx_snr: how the repeater heard my radio (forward); tx_snr: how my radio heard the repeater (return).
    expect(s.fwd?.snr).toBe(3.4)
    expect(s.fwd?.margin).toBeCloseTo(13.4)
    expect(s.ret?.snr).toBe(5.1)
    expect(s.ret?.margin).toBeCloseTo(15.1)
    expect(s.band).toBe('solid')
    expect(s.unknown).toBe(false)
    expect(s.source).toBe('trace')
  })
  it('direct without samples: the segment is unknown, not zero', () => {
    const m = buildRouteModel({ ...base, reach: reach({}), links: [] })
    const s = m.segments[0]
    expect(s.unknown).toBe(true)
    expect(s.fwd).toBeNull()
    expect(s.ret).toBeNull()
    expect(s.band).toBe('none')
  })
  it('ignores failed traces and samples of other peers', () => {
    const m = buildRouteModel({ ...base, reach: reach({}), links: [sample({ ok: false }), sample({ peer: RELAY1, from: RELAY1, rx_snr: 9, tx_snr: 9 })] })
    expect(m.segments[0].unknown).toBe(true)
  })
  it('takes the newest value per direction', () => {
    const m = buildRouteModel({ ...base, reach: reach({}), links: [sample({ ts: NOW - 9 * 60_000, rx_snr: 1, tx_snr: 2 }), sample({ ts: NOW - 60_000, rx_snr: 6 })] })
    expect(m.segments[0].fwd?.snr).toBe(6)
    expect(m.segments[0].ret?.snr).toBe(2)
  })
  it('one direction known: the other stays null and the band comes from the known side', () => {
    const m = buildRouteModel({ ...base, reach: reach({}), links: [sample({ rx_snr: -9 })] })
    expect(m.segments[0].ret).toBeNull()
    expect(m.segments[0].unknown).toBe(false)
    expect(m.segments[0].band).toBe('marginal')
  })
  it('remote: relays in order, only the last segment has readings, the rest are unknown', () => {
    const m = buildRouteModel({
      ...base,
      reach: reach({ route: 'remote', hops: 2, path: [hop(RELAY1, 'Lighthouse RPT'), hop(RELAY2, 'Ridge RPT')] }),
      links: [sample({ peer: RELAY2, from: RELAY2, to: R, route: 'remote', via: [RELAY1, RELAY2], rx_snr: -1.5, tx_snr: 0.2 })],
    })
    expect(m.kind).toBe('remote')
    expect(m.badge).toBe('REMOTE (2 relays)')
    expect(m.nodes.map((n) => n.label)).toEqual(['My radio', 'Lighthouse RPT', 'Ridge RPT', 'Pine Hill RPT'])
    expect(m.nodes[1].key).toBe(RELAY1)
    expect(m.segments.map((s) => s.unknown)).toEqual([true, true, false])
    expect(m.segments[2].fwd?.margin).toBeCloseTo(8.5)
    expect(m.segments[2].band).toBe('thin')
  })
  it('remote with one relay says "1 relay"', () => {
    const m = buildRouteModel({ ...base, reach: reach({ route: 'remote', hops: 1, path: [hop(RELAY1, 'Lighthouse RPT')] }), links: [] })
    expect(m.badge).toBe('REMOTE (1 relay)')
  })
  it('remote without a resolvable path draws placeholder relays and no links', () => {
    const m = buildRouteModel({ ...base, reach: reach({ route: 'remote', hops: 2, path: [] }), links: [] })
    expect(m.nodes).toHaveLength(4)
    expect(m.nodes[1].label).toBe('relay 1')
    expect(m.nodes[1].key).toBeUndefined()
  })
  it('marks an unresolved relay hash as uncertain', () => {
    const m = buildRouteModel({ ...base, reach: reach({ route: 'remote', hops: 1, path: [{ hash: '7a', by: 'unknown' }] }), links: [] })
    expect(m.nodes[1].uncertain).toBe(true)
    expect(m.nodes[1].label).toBe('relay 1')
    expect(m.nodes[1].sub).toContain('7a')
  })
  it('unknown route: two nodes joined by one unknown segment, badge ROUTE UNKNOWN, samples not used', () => {
    const m = buildRouteModel({ ...base, reach: reach({ route: 'unknown', hops: null, out_path_len: -1, last_hops: null }), links: [sample({ rx_snr: 3, tx_snr: 3 })] })
    expect(m.kind).toBe('unknown')
    expect(m.badge).toBe('ROUTE UNKNOWN')
    expect(m.segments).toHaveLength(1)
    expect(m.segments[0].unknown).toBe(true)
  })
  it('without a decode limit the SNR is kept and the margin is null', () => {
    const m = buildRouteModel({ ...base, limitDb: null, sf: 6, reach: reach({}), links: [sample({ rx_snr: 3, tx_snr: 4 })] })
    expect(m.segments[0].fwd?.snr).toBe(3)
    expect(m.segments[0].fwd?.margin).toBeNull()
    expect(m.segments[0].band).toBe('none')
    expect(m.segments[0].unknown).toBe(false)
  })
  it('carries the path disagreement through', () => {
    const m = buildRouteModel({ ...base, reach: reach({ path_disagrees: true }), links: [] })
    expect(m.pathDisagrees).toBe(true)
  })

  describe('with per-segment readings (route-segments)', () => {
    const node = (role: HopNode['role'], key?: string): HopNode => ({ role, key, ambiguous: false })
    const hs = (ts: number, fwd: number | null, rev: number | null): HopSample => ({ ts, trace_id: 1, fwd_snr: fwd, rev_snr: rev, source: 'trace', sf: 8 })
    const segs = (samples: HopSample[][]): RouteSegments => ({
      public_key: R,
      route: 'remote',
      source: 'out_path',
      nodes: [node('companion'), node('relay', RELAY1), node('relay', RELAY2), node('repeater', R)],
      segments: samples.map((s, index) => ({ index, from: node('companion'), to: node('relay'), samples: s })),
    })
    const remote = reach({ route: 'remote', hops: 2, path: [hop(RELAY1, 'Lighthouse RPT'), hop(RELAY2, 'Ridge RPT')] })

    it('fills every hop of a remote route, so the earlier segments are no longer unknown', () => {
      const m = buildRouteModel({ ...base, reach: remote, links: [], segments: segs([[hs(NOW - 5000, 4, 3)], [hs(NOW - 5000, -3.5, -4)], [hs(NOW - 5000, -2, -3)]]) })
      expect(m.segments.map((s) => s.unknown)).toEqual([false, false, false])
      expect(m.segments[0].fwd?.snr).toBe(4)
      expect(m.segments[0].ret?.snr).toBe(3)
      expect(m.segments[0].fwd?.margin).toBeCloseTo(14)
      expect(m.segments[0].band).toBe('solid')
      expect(m.segments[1].band).toBe('thin')
      expect(m.segments[2].fwd?.margin).toBeCloseTo(8)
      expect(m.segments[2].band).toBe('thin')
      expect(m.segments[0].source).toBe('trace')
    })
    it('takes the newest reading per direction and leaves an uncovered direction null', () => {
      const m = buildRouteModel({ ...base, reach: remote, links: [], segments: segs([[hs(NOW - 9000, 1, 2), hs(NOW - 1000, 6, null)], [], []]) })
      expect(m.segments[0].fwd?.snr).toBe(6)
      expect(m.segments[0].ret?.snr).toBe(2)
      expect(m.segments[1].unknown).toBe(true)
    })
    it('the last hop also uses link samples of the repeater, newest first', () => {
      const link = sample({ peer: RELAY2, from: RELAY2, to: R, route: 'remote', via: [RELAY1, RELAY2], rx_snr: 9, tx_snr: 8, ts: NOW - 500 })
      const m = buildRouteModel({ ...base, reach: remote, links: [link], segments: segs([[], [], [hs(NOW - 5000, -2, -3)]]) })
      expect(m.segments[2].fwd?.snr).toBe(9)
      expect(m.segments[2].ret?.snr).toBe(8)
    })
    it('ignores readings for a route of another length', () => {
      const stale = { ...segs([[hs(NOW, 4, 3)], [hs(NOW, 4, 3)]]), nodes: [node('companion'), node('relay', RELAY1), node('repeater', R)] }
      const m = buildRouteModel({ ...base, reach: remote, links: [], segments: stale })
      expect(m.segments.map((s) => s.unknown)).toEqual([true, true, true])
    })
    it('does not change a direct route', () => {
      const m = buildRouteModel({ ...base, reach: reach({}), links: [sample({ rx_snr: 3.4, tx_snr: 5.1 })], segments: { ...segs([[hs(NOW, 99, 99)]]), route: 'direct', nodes: [node('companion'), node('repeater', R)] } })
      expect(m.segments[0].fwd?.snr).toBe(3.4)
    })
  })
})
