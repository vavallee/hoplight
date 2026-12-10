// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { ElementDefinition } from 'cytoscape'
import type { TopoEdge, Topology } from '../../api/types'
import { NODE_COLOR, typeNameOf } from '../../lib/nodes'
import { snrColor } from '../../lib/signal'

export const UNRESOLVED_COLOR = '#52525b' // zinc-600

export function edgeId(e: Pick<TopoEdge, 'source' | 'target'>): string {
  return `${e.source}|${e.target}`
}

/** Hop distance from the self node (BFS over undirected edges). Unreachable
 * nodes are absent from the map. */
export function hopLevels(topo: Topology): Map<string, number> {
  const levels = new Map<string, number>()
  const self = topo.nodes.find((n) => n.self)
  if (!self) return levels
  const adj = new Map<string, string[]>()
  for (const e of topo.edges) {
    if (!adj.has(e.source)) adj.set(e.source, [])
    if (!adj.has(e.target)) adj.set(e.target, [])
    adj.get(e.source)!.push(e.target)
    adj.get(e.target)!.push(e.source)
  }
  levels.set(self.id, 0)
  const queue = [self.id]
  while (queue.length) {
    const cur = queue.shift()!
    const d = levels.get(cur)!
    for (const nb of adj.get(cur) ?? []) {
      if (!levels.has(nb)) {
        levels.set(nb, d + 1)
        queue.push(nb)
      }
    }
  }
  return levels
}

/** Edge width grows with log(observation count). */
export function edgeWidth(count: number): number {
  return Math.min(8, 1 + Math.log2(1 + Math.max(0, count)))
}

export function buildElements(topo: Topology): ElementDefinition[] {
  const levels = hopLevels(topo)
  const maxLevel = Math.max(0, ...levels.values())
  const ids = new Set(topo.nodes.map((n) => n.id))
  const els: ElementDefinition[] = []
  for (const n of topo.nodes) {
    const t = typeNameOf(n.type)
    const level = levels.get(n.id)
    els.push({
      group: 'nodes',
      data: {
        id: n.id,
        label: n.self ? `${n.name || 'this radio'} (self)` : n.name || (n.id.startsWith('?') ? n.id.slice(1) : n.id.slice(0, 8)),
        type: t,
        color: n.resolved ? NODE_COLOR[t] : UNRESOLVED_COLOR,
        self: !!n.self,
        resolved: n.resolved,
        size: n.self ? 34 : 16 + Math.min(14, Math.sqrt(n.degree) * 4),
        // concentric: higher values sit closer to the centre.
        rank: level === undefined ? 0 : maxLevel + 1 - level,
      },
    })
  }
  for (const e of topo.edges) {
    if (!ids.has(e.source) || !ids.has(e.target) || e.source === e.target) continue
    els.push({
      group: 'edges',
      data: {
        id: edgeId(e),
        source: e.source,
        target: e.target,
        width: edgeWidth(e.count),
        color: snrColor(e.snr),
        ambiguous: !!e.ambiguous,
      },
    })
  }
  return els
}
