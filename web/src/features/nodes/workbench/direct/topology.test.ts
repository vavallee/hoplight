// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { PathHop } from '../../../../api/types'
import type { DirectRow } from './model'
import { bearingKm, polarMarks, topologyModel } from './topology'

const side = (margin: number | null) => ({ snr: margin, margin, band: margin === null ? ('none' as const) : margin >= 10 ? ('solid' as const) : margin >= 3 ? ('thin' as const) : margin >= 0 ? ('marginal' as const) : ('below' as const), source: margin === null ? null : ('trace' as const), ts: margin === null ? null : 1, sf: 7 })
const row = (key: string, rx: number | null, tx: number | null): DirectRow => ({
  key,
  name: key,
  rx: side(rx),
  tx: side(tx),
  sent: 0,
  ok: 0,
  replyRate: null,
  newest: 1,
  weakest: [rx, tx].filter((x): x is number => x !== null).reduce<number | null>((a, b) => (a === null ? b : Math.min(a, b)), null),
  stale: false,
  neverHeard: false,
  oneSided: false,
  limitDb: -7.5,
  samples: [],
})

describe('bearingKm', () => {
  it('measures due east and due north', () => {
    const e = bearingKm({ lat: 0, lon: 0 }, { lat: 0, lon: 1 })
    expect(e.bearing).toBeCloseTo(90, 3)
    expect(e.km).toBeCloseTo(111.19, 1)
    expect(bearingKm({ lat: 10, lon: 5 }, { lat: 11, lon: 5 }).bearing).toBeCloseTo(0, 3)
    expect(bearingKm({ lat: 0, lon: 5 }, { lat: 0, lon: 4 }).bearing).toBeCloseTo(270, 3)
  })
})

describe('topologyModel', () => {
  const rows = [row('q', 15, 12), row('m', 3, null), row('f', -2, 1)]
  it('puts direct neighbours on ring 1, weakest first from the top, and gives each edge its weaker band', () => {
    const m = topologyModel({ repeater: 'R', rows, route: 'unknown', path: [], selfLabel: 'Me', selfKey: null })
    const ring1 = m.nodes.filter((n) => n.ring === 1)
    expect(ring1.map((n) => n.id)).toEqual(['f', 'm', 'q'])
    const edge = (id: string) => m.edges.find((e) => e.to === id)!
    expect(edge('q')).toMatchObject({ band: 'solid', margin: 12, measured: true })
    expect(edge('m')).toMatchObject({ band: 'thin', margin: 3 })
    expect(edge('f').band).toBe('below')
  })
  it('draws a missing side as no reading', () => {
    const m = topologyModel({ repeater: 'R', rows: [row('x', null, null)], route: 'unknown', path: [], selfLabel: 'Me', selfKey: null })
    expect(m.edges[0]).toMatchObject({ band: 'none', margin: null, measured: false })
  })
  it('puts my radio on ring 1 when the route is direct, and marks its edge as the active route', () => {
    const m = topologyModel({ repeater: 'R', rows, route: 'direct', path: [], selfLabel: 'Me', selfKey: 'me', selfMargins: { rx: 8, tx: 4 } })
    const me = m.nodes.find((n) => n.kind === 'self')!
    expect(me.ring).toBe(1)
    expect(m.edges.find((e) => e.to === me.id)).toMatchObject({ active: true, band: 'thin' })
  })
  it('chains relays outwards on a remote route and puts my radio on the outermost ring', () => {
    const path: PathHop[] = [
      { hash: 'aa', key: 'low', name: 'Low Pass', by: 'unique' },
      { hash: 'bb', key: 'tall', name: 'Tall Pine', by: 'unique' },
    ]
    const m = topologyModel({ repeater: 'R', rows: [row('q', 5, 5)], route: 'remote', path, selfLabel: 'Me', selfKey: 'me' })
    expect(m.nodes.find((n) => n.id === 'tall')!.ring).toBe(1)
    expect(m.nodes.find((n) => n.id === 'low')!.ring).toBe(2)
    expect(m.nodes.find((n) => n.kind === 'self')!.ring).toBe(3)
    const active = m.edges.filter((e) => e.active)
    expect(active).toHaveLength(3)
    expect(active.every((e) => !e.measured || e.band !== undefined)).toBe(true)
    expect(m.rings).toBe(3)
  })
  it('reuses a relay that is also a measured neighbour', () => {
    const path: PathHop[] = [{ hash: 'qq', key: 'q', name: 'q', by: 'unique' }]
    const m = topologyModel({ repeater: 'R', rows: [row('q', 5, 5)], route: 'remote', path, selfLabel: 'Me', selfKey: 'me' })
    expect(m.nodes.filter((n) => n.id === 'q')).toHaveLength(1)
    expect(m.edges.find((e) => e.to === 'q' && e.from === 'R')).toMatchObject({ measured: true, active: true })
  })
})

describe('polarMarks', () => {
  it('places neighbours with positions and counts those without', () => {
    const rows = [row('a', 12, 12), row('b', 1, 2), row('c', 5, 5)]
    const pos = { R: { lat: 0, lon: 0 }, a: { lat: 0, lon: 0.1 }, b: { lat: 0.1, lon: 0 } } as Record<string, { lat: number; lon: number }>
    const out = polarMarks(rows, 'R', (k) => pos[k] ?? null, 'a')
    expect(out.marks.map((p) => p.id)).toEqual(['a', 'b'])
    expect(out.unplaced).toEqual(['c'])
    expect(out.marks[0]).toMatchObject({ selected: true, band: 'solid' })
    expect(out.marks[1]!.bearing).toBeCloseTo(0, 1)
  })
  it('places nothing when the repeater itself has no position', () => {
    const out = polarMarks([row('a', 1, 1)], 'R', () => null, null)
    expect(out.marks).toEqual([])
    expect(out.unplaced).toEqual(['a'])
    expect(out.noOrigin).toBe(true)
  })
})
