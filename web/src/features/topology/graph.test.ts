// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { TopoEdge, TopoNode, Topology } from '../../api/types'
import { UNRESOLVED_COLOR, buildElements, edgeId, edgeWidth, hopLevels } from './graph'

const node = (id: string, extra: Partial<TopoNode> = {}): TopoNode => ({
  id,
  name: id,
  type: 'repeater',
  last_seen: 0,
  resolved: true,
  degree: 1,
  relayed: 0,
  ...extra,
})
const edge = (source: string, target: string, extra: Partial<TopoEdge> = {}): TopoEdge => ({
  source,
  target,
  count: 1,
  last_seen: 0,
  sources: ['advert'],
  ...extra,
})
const topo = (nodes: TopoNode[], edges: TopoEdge[]): Topology => ({ nodes, edges, ambiguous_prefixes: null })

describe('hopLevels', () => {
  it('counts hops from the self node, ignoring edge direction', () => {
    const t = topo([node('me', { self: true }), node('a'), node('b'), node('c'), node('lonely')], [edge('a', 'me'), edge('a', 'b'), edge('c', 'b')])
    const levels = hopLevels(t)
    expect([...levels]).toEqual([
      ['me', 0],
      ['a', 1],
      ['b', 2],
      ['c', 3],
    ])
    expect(levels.has('lonely')).toBe(false)
  })

  it('is empty when there is no self node', () => {
    expect(hopLevels(topo([node('a')], [])).size).toBe(0)
  })

  it('takes the shortest route when there are two', () => {
    const t = topo([node('me', { self: true }), node('a'), node('b')], [edge('me', 'a'), edge('a', 'b'), edge('me', 'b')])
    expect(hopLevels(t).get('b')).toBe(1)
  })
})

describe('edgeWidth', () => {
  it('grows with the log of the count and is capped', () => {
    expect(edgeWidth(0)).toBe(1)
    expect(edgeWidth(1)).toBe(2)
    expect(edgeWidth(3)).toBe(3)
    expect(edgeWidth(1_000_000)).toBe(8)
    expect(edgeWidth(-5)).toBe(1)
  })
})

describe('buildElements', () => {
  const t = topo(
    [node('me', { self: true, name: '' }), node('c0ffee01aabb', { name: '', degree: 4 }), node('?b0', { name: '', resolved: false, type: 'unknown' }), node('ridge', { name: 'Ridge' })],
    [edge('me', 'c0ffee01aabb', { snr: 8, count: 3 }), edge('c0ffee01aabb', '?b0', { ambiguous: true }), edge('me', 'missing'), edge('ridge', 'ridge')],
  )
  const els = buildElements(t)
  const byId = (id: string) => els.find((e) => e.data.id === id)!

  it('labels nodes by name, then by key', () => {
    expect(byId('me').data.label).toBe('this radio (self)')
    expect(byId('c0ffee01aabb').data.label).toBe('c0ffee01')
    expect(byId('?b0').data.label).toBe('b0')
    expect(byId('ridge').data.label).toBe('Ridge')
  })

  it('colours unresolved hops grey and sizes the self node largest', () => {
    expect(byId('?b0').data.color).toBe(UNRESOLVED_COLOR)
    expect(byId('me').data.size).toBe(34)
    expect(byId('c0ffee01aabb').data.size).toBe(24)
  })

  it('ranks nearer nodes higher, and nodes with no route lowest', () => {
    expect(byId('me').data.rank).toBeGreaterThan(byId('c0ffee01aabb').data.rank)
    expect(byId('ridge').data.rank).toBe(0)
  })

  it('drops edges whose ends are missing and self loops', () => {
    const edges = els.filter((e) => e.group === 'edges')
    expect(edges.map((e) => e.data.id)).toEqual([edgeId({ source: 'me', target: 'c0ffee01aabb' }), edgeId({ source: 'c0ffee01aabb', target: '?b0' })])
  })

  it('carries width and ambiguity to the edge', () => {
    expect(byId('me|c0ffee01aabb').data.width).toBe(3)
    expect(byId('c0ffee01aabb|?b0').data.ambiguous).toBe(true)
    expect(byId('me|c0ffee01aabb').data.ambiguous).toBe(false)
  })
})
