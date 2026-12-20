// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { HopSample, RouteSegments } from '../../../api/remoteTypes'
import type { LinkSample, PathHop, Reachability } from '../../../api/types'
import type { MarginBand } from '../../../lib/signal'
import { segmentBand } from './routeMath'

/** One end of a segment of the route strip. */
export interface RouteNode {
  id: string
  label: string
  /** Second line: "relay 1, hash 7a", "repeater, 2 relays". */
  sub: string
  /** Full public key when known; relays with a key link to their node page. */
  key?: string
  /** The hash matches several nodes or none: drawn dashed with "?". */
  uncertain?: boolean
  role: 'self' | 'relay' | 'target'
}

/** One measured direction of a segment. */
export interface SegmentDir {
  snr: number
  /** dB over the decode limit; null when the radio's spreading factor has none. */
  margin: number | null
  /** Unix ms of the reading. */
  ts: number
  source: LinkSample['source']
}

export interface RouteSegment {
  /** Heard by the next node along the strip (towards the repeater). */
  fwd: SegmentDir | null
  /** Heard by the previous node (back towards my radio). */
  ret: SegmentDir | null
  band: MarginBand
  /** Neither direction has a reading. */
  unknown: boolean
  /** Source and time of the newest reading, for the caption. */
  source: LinkSample['source'] | null
  ts: number | null
}

export interface RouteModel {
  kind: 'direct' | 'remote' | 'unknown'
  badge: string
  nodes: RouteNode[]
  segments: RouteSegment[]
  pathDisagrees: boolean
  /** Hop counts behind the disagreement, for the sentence. */
  storedHops: number | null
  lastHops: number | null
}

export interface RouteInput {
  reach: Reachability
  links: LinkSample[]
  selfName: string
  targetName: string
  /** Spreading factor of my radio; only used to say why a margin is missing. */
  sf: number | null | undefined
  /** Decode limit in dB at that spreading factor, null when none. */
  limitDb: number | null | undefined
  /**
   * Readings for every hop of a remote route (GET /contacts/{key}/route-segments).
   * Without them only the hop into the repeater has readings. Ignored when its
   * nodes do not number the strip's, which means it was fetched for another route.
   */
  segments?: RouteSegments
}

const lc = (s: string) => s.toLowerCase()

function peerIs(peer: string, node: RouteNode, hop?: PathHop): boolean {
  if (!peer) return false
  const p = lc(peer)
  const k = node.key ? lc(node.key) : ''
  if (k && (k.startsWith(p) || p.startsWith(k))) return true
  const h = hop?.hash ? lc(hop.hash) : ''
  return !!h && (h.startsWith(p) || p.startsWith(h))
}

function readings(samples: LinkSample[], limitDb: number | null | undefined) {
  const best: { fwd: SegmentDir | null; ret: SegmentDir | null } = { fwd: null, ret: null }
  const make = (snr: number, s: LinkSample): SegmentDir => ({
    snr,
    margin: limitDb === null || limitDb === undefined ? null : snr - limitDb,
    ts: s.ts,
    source: s.source,
  })
  for (const s of samples) {
    // rx_snr: how the repeater heard its peer (towards the repeater).
    if (typeof s.rx_snr === 'number' && (!best.fwd || s.ts > best.fwd.ts)) best.fwd = make(s.rx_snr, s)
    // tx_snr: how the peer heard the repeater (back along the strip).
    if (typeof s.tx_snr === 'number' && (!best.ret || s.ts > best.ret.ts)) best.ret = make(s.tx_snr, s)
  }
  return best
}

function segment(samples: LinkSample[], limitDb: number | null | undefined): RouteSegment {
  const { fwd, ret } = readings(samples, limitDb)
  const newest = [fwd, ret].filter((d): d is SegmentDir => d !== null).sort((a, b) => b.ts - a.ts)[0] ?? null
  return {
    fwd,
    ret,
    band: segmentBand(fwd?.margin, ret?.margin),
    unknown: fwd === null && ret === null,
    source: newest?.source ?? null,
    ts: newest?.ts ?? null,
  }
}

/** A route-segments reading as a link sample: rx is towards the repeater (forward), tx the way back. */
function sampleOf(h: HopSample): LinkSample {
  return { ts: h.ts, peer: '', source: 'trace', ok: true, ...(h.fwd_snr !== null && { rx_snr: h.fwd_snr }), ...(h.rev_snr !== null && { tx_snr: h.rev_snr }), route: 'remote', via: [], from: '', to: '', sf: h.sf }
}

const unknownSegment = (): RouteSegment => segment([], null)

/** The strip of my radio, its relays and the repeater, with what is known of each link. */
export function buildRouteModel(input: RouteInput): RouteModel {
  const { reach, links, selfName, targetName, limitDb } = input
  const good = links.filter((l) => l.ok)
  const me: RouteNode = { id: 'self', label: selfName, sub: input.sf ? `my radio, SF${input.sf} (${typeof limitDb === 'number' ? `${limitDb} dB` : 'no limit'})` : 'my radio', role: 'self' }
  const common = { pathDisagrees: reach.path_disagrees, storedHops: reach.out_path_len >= 0 ? reach.out_path_len & 0x3f : null, lastHops: reach.last_hops }
  const target = (sub: string): RouteNode => ({ id: 'target', label: targetName, sub, key: reach.public_key, role: 'target' })

  if (reach.route === 'direct') {
    return {
      kind: 'direct',
      badge: 'DIRECT',
      nodes: [me, target('repeater, 0 relays')],
      segments: [segment(good.filter((l) => l.peer === ''), limitDb)],
      ...common,
    }
  }
  if (reach.route === 'unknown') {
    return { kind: 'unknown', badge: 'ROUTE UNKNOWN', nodes: [me, target('repeater, flood route')], segments: [unknownSegment()], ...common }
  }
  // remote
  const n = Math.max(reach.path.length, reach.hops ?? 0, 1)
  const relays: { node: RouteNode; hop?: PathHop }[] = []
  for (let i = 0; i < n; i++) {
    const hop = reach.path[i]
    const num = i + 1
    if (!hop) {
      relays.push({ node: { id: `relay-${num}`, label: `relay ${num}`, sub: `relay ${num}, not identified`, uncertain: true, role: 'relay' } })
      continue
    }
    const resolved = hop.by !== 'unknown' && !!hop.key
    relays.push({
      hop,
      node: {
        id: `relay-${num}`,
        label: resolved && hop.name ? hop.name : `relay ${num}`,
        sub: `relay ${num}, hash ${hop.hash}`,
        key: hop.key,
        uncertain: !resolved || (hop.candidates?.length ?? 0) > 1,
        role: 'relay',
      },
    })
  }
  const nodes = [me, ...relays.map((r) => r.node), target(`repeater, ${n} ${n === 1 ? 'relay' : 'relays'}`)]
  const segments = nodes.slice(1).map(() => unknownSegment())
  // Link samples only describe the hop into the repeater: traces report segments that touch it.
  const last = relays[relays.length - 1]
  const intoRepeater = last ? good.filter((l) => peerIs(l.peer, last.node, last.hop)) : []
  const covered = input.segments && input.segments.route === 'remote' && input.segments.nodes.length === nodes.length ? input.segments.segments : null
  if (covered && covered.length === segments.length) {
    // The traces cover every hop; the neighbour table adds to the hop into the repeater.
    covered.forEach((c, i) => {
      const own = c.samples.map(sampleOf)
      segments[i] = segment(i === segments.length - 1 ? [...own, ...intoRepeater] : own, limitDb)
    })
  } else if (last) segments[segments.length - 1] = segment(intoRepeater, limitDb)
  return { kind: 'remote', badge: `REMOTE (${n} ${n === 1 ? 'relay' : 'relays'})`, nodes, segments, ...common }
}
