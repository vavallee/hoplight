// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { PathHop } from '../../../../api/types'
import { marginBand, type MarginBand } from '../../../../lib/signal'
import type { DirectRow } from './model'

export interface LatLon {
  lat: number
  lon: number
}

const EARTH_KM = 6371.0088

/** Distance in km and initial bearing (degrees clockwise from north, 0 to 360) from one point to another. */
export function bearingKm(from: LatLon, to: LatLon): { km: number; bearing: number } {
  const r = Math.PI / 180
  const p1 = from.lat * r
  const p2 = to.lat * r
  const dl = (to.lon - from.lon) * r
  const a = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2
  const km = 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(a)))
  const y = Math.sin(dl) * Math.cos(p2)
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl)
  return { km, bearing: (Math.atan2(y, x) / r + 360) % 360 }
}

export type TopoKind = 'repeater' | 'neighbour' | 'relay' | 'self'

export interface TopoNode {
  id: string
  label: string
  kind: TopoKind
  ring: number
  /** Unit-circle position, the repeater at (0, 0), the outer ring at radius 1. */
  x: number
  y: number
}

export interface TopoEdge {
  from: string
  to: string
  /** Band of the weaker direction; none when nothing was measured. */
  band: MarginBand
  margin: number | null
  /** At least one direction has a reading. */
  measured: boolean
  /** On the route HopLight uses to reach this repeater. */
  active: boolean
}

export interface TopologyInput {
  repeater: string
  repeaterLabel?: string
  rows: DirectRow[]
  route: 'direct' | 'remote' | 'unknown'
  /** Relays on the route, the one nearest my radio first. */
  path: PathHop[]
  selfLabel: string
  selfKey: string | null
  /** Margins of the link between my radio and this repeater when it is direct. */
  selfMargins?: { rx: number | null; tx: number | null }
}

export interface TopologyModel {
  nodes: TopoNode[]
  edges: TopoEdge[]
  rings: number
}

const weaker = (a: number | null, b: number | null): number | null => (a === null ? b : b === null ? a : Math.min(a, b))

/**
 * The ringed view centred on the repeater: ring 1 is its zero-hop
 * neighbours (weakest first, clockwise from the top), further rings are the
 * relays of the route in use, with my radio on the outermost ring of the
 * route. Edges carry the band of the weaker direction.
 */
export function topologyModel(inp: TopologyInput): TopologyModel {
  const rows = [...inp.rows].sort((a, b) => (a.weakest === null ? 1 : b.weakest === null ? -1 : a.weakest - b.weakest) || a.name.localeCompare(b.name))
  const byKey = new Map(rows.map((r) => [r.key, r]))
  type Draft = { id: string; label: string; kind: TopoKind; ring: number; angle?: number }
  const drafts: Draft[] = rows.map((r) => ({ id: r.key, label: r.name, kind: 'neighbour', ring: 1 }))
  const edges: TopoEdge[] = []
  const edgeFor = (from: string, to: string, w: number | null, active: boolean): TopoEdge => ({ from, to, band: marginBand(w), margin: w, measured: w !== null, active })
  const R = inp.repeater

  if (inp.route === 'direct') {
    drafts.push({ id: 'self', label: inp.selfLabel, kind: 'self', ring: 1 })
    const w = weaker(inp.selfMargins?.rx ?? null, inp.selfMargins?.tx ?? null)
    edges.push(edgeFor(R, 'self', w, true))
  }
  const chain: string[] = []
  if (inp.route === 'remote') {
    const relays = [...inp.path].reverse() // nearest the repeater first
    relays.forEach((h, i) => {
      const id = h.key ?? h.hash
      chain.push(id)
      if (!byKey.has(id)) drafts.push({ id, label: h.name || h.hash, kind: 'relay', ring: i + 1 })
    })
    drafts.push({ id: 'self', label: inp.selfLabel, kind: 'self', ring: relays.length + 1 })
    chain.push('self')
  }
  // Ring-1 members spread evenly; outer chain members continue radially from the ring-1 relay.
  const ring1 = drafts.filter((d) => d.ring === 1)
  ring1.forEach((d, i) => {
    d.angle = -Math.PI / 2 + (2 * Math.PI * i) / Math.max(1, ring1.length)
  })
  const chainAngle = chain.length ? (drafts.find((d) => d.id === chain[0])?.angle ?? -Math.PI / 2) : 0
  const rings = Math.max(1, ...drafts.map((d) => d.ring))
  const nodes: TopoNode[] = [{ id: R, label: inp.repeaterLabel ?? R, kind: 'repeater', ring: 0, x: 0, y: 0 }]
  for (const d of drafts) {
    const a = d.ring === 1 ? d.angle! : chainAngle
    const rr = rings === 1 ? 1 : 0.45 + (0.55 * (d.ring - 1)) / (rings - 1)
    nodes.push({ id: d.id, label: d.label, kind: d.kind, ring: d.ring, x: Math.cos(a) * rr, y: Math.sin(a) * rr })
  }
  for (const r of rows) {
    const act = chain[0] === r.key
    edges.push(edgeFor(R, r.key, r.weakest, act))
  }
  if (chain.length) {
    let prev = R
    chain.forEach((id, i) => {
      if (i > 0 || !byKey.has(id)) edges.push(edgeFor(prev, id, null, true))
      prev = id
    })
  }
  return { nodes, edges, rings }
}

export interface PolarMarkModel {
  id: string
  label: string
  km: number
  bearing: number
  band: MarginBand
  margin: number | null
  selected: boolean
}

/** Neighbours with a known position as bearing and distance from the repeater; the rest are listed in `unplaced`. */
export function polarMarks(rows: DirectRow[], repeaterKey: string, posOf: (key: string) => LatLon | null, sel: string | null): { marks: PolarMarkModel[]; unplaced: string[]; noOrigin: boolean } {
  const origin = posOf(repeaterKey)
  const marks: PolarMarkModel[] = []
  const unplaced: string[] = []
  for (const r of rows) {
    const p = origin ? posOf(r.key) : null
    if (!origin || !p) {
      unplaced.push(r.key)
      continue
    }
    marks.push({ id: r.key, label: r.name, ...bearingKm(origin, p), band: marginBand(r.weakest), margin: r.weakest, selected: r.key === sel })
  }
  return { marks, unplaced, noOrigin: !origin }
}
