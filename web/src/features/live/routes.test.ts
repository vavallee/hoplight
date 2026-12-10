// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { PathHop } from '../../api/types'
import { segments } from './animator'
import { packetRoute, traceRoute } from './routes'

const hop = (key: string, by: PathHop['by'] = 'unique'): PathHop => ({ hash: key.slice(0, 2), key, by })

describe('packetRoute', () => {
  const base = { route_type: 1, payload_type: 5, resolved: [hop('bb11')] }
  const ids = (p: Parameters<typeof packetRoute>[0]) => packetRoute(p, 'self').map((x) => x.id)

  it('ends at this radio', () => {
    expect(ids(base)).toEqual(['bb11', 'self'])
  })
  it('starts at the sender when known', () => {
    expect(ids({ ...base, payload_type: 4, origin: 'cc11' })).toEqual(['cc11', 'bb11', 'self'])
  })
  it('skips direct-routed packets, whose path is still to be travelled', () => {
    expect(ids({ ...base, route_type: 2 })).toEqual([])
  })
  it('draws a zero-hop advert', () => {
    expect(ids({ route_type: 2, payload_type: 4, origin: 'cc11' })).toEqual(['cc11', 'self'])
  })
  it('has nothing to draw with no origin and no hops', () => {
    expect(ids({ ...base, resolved: [] })).toEqual([])
  })
  it('flags guessed hops and keeps unknown ones as prefixes', () => {
    expect(packetRoute({ ...base, resolved: [hop('aa22', 'recent'), { hash: 'ff', by: 'unknown' }] }, 'self')).toEqual([
      { id: 'aa22', ambiguous: true },
      { id: '?ff' },
      { id: 'self' },
    ])
  })
})

describe('traceRoute', () => {
  it('goes out and back', () => {
    expect(traceRoute([hop('bb11')], 'self').map((p) => p.id)).toEqual(['self', 'bb11', 'self'])
  })
})

describe('segments', () => {
  const place = (id: string) => (id.startsWith('?') ? null : ([0, 0] as [number, number]))

  it('bridges unplaceable hops and marks the bridge uncertain', () => {
    expect(segments([{ id: 'a' }, { id: '?x' }, { id: 'b' }, { id: 'c' }], place)).toEqual([
      { from: 'a', to: 'b', uncertain: true },
      { from: 'b', to: 'c', uncertain: false },
    ])
  })
})
