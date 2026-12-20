// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { PathHop } from './types'

/** A time range for the route endpoints: from and to in Unix ms, or `since` (a duration like "168h") standing in for from. */
export interface RouteRange {
  from?: number
  to?: number
  since?: string
}

/** One node of a route: my radio, a relay or the repeater (GET /contacts/{key}/route-segments). */
export interface HopNode {
  role: 'companion' | 'relay' | 'repeater'
  /** The relay's hash as stored in the route. */
  hash?: string
  key?: string
  name?: string
  by?: PathHop['by']
  /** The hash fits more than one known node: key is the likeliest, not a certain, match. */
  ambiguous: boolean
  candidates?: { key: string; name: string }[]
}

/** One trace's reading of one hop. fwd_snr is the SNR at which the second node heard the first (towards the repeater), rev_snr the other way; null when the trace did not cover that direction. */
export interface HopSample {
  ts: number
  trace_id: number
  fwd_snr: number | null
  rev_snr: number | null
  source: 'trace'
  /** Spreading factor in force when the trace was recorded; null on older rows. */
  sf: number | null
}

export interface HopSegment {
  index: number
  from: HopNode
  to: HopNode
  samples: HopSample[]
}

/** GET /contacts/{key}/route-segments: every hop from my radio to the repeater with the traces that covered it. */
export interface RouteSegments {
  public_key: string
  route: 'direct' | 'remote' | 'unknown'
  /** Where the relays come from: the stored out path, the newest trace through relays, or nowhere. */
  source: 'out_path' | 'trace' | 'none'
  nodes: HopNode[]
  segments: HopSegment[]
}

/** One stretch during which the stored route stayed the same. Times are Unix ms. */
export interface RouteHistoryEntry {
  route: 'direct' | 'remote' | 'unknown'
  /** Relays; -1 when there is no stored route (packets are flooded). */
  hops: number
  hash_size: number
  path: PathHop[]
  first_seen: number
  last_seen: number
  /** When the next route replaced this one; null for the current route. */
  until: number | null
  /** Hop count of the latest packet heard from the node while this route was stored, and how many were counted. */
  heard_hops: number | null
  heard_count: number
}

/** GET /contacts/{key}/route-history. */
export interface RouteHistory {
  public_key: string
  from: number
  to: number
  /** Route changes inside the range. */
  changes: number
  routes: RouteHistoryEntry[]
}

export interface ReachedVia {
  /** out_path: the node's stored route passes the repeater; advert: adverts from the node arrived through it. */
  evidence: 'out_path' | 'advert'
  /** The repeater is relay `position` of `of`; counted from my radio for out_path and from the node for advert. */
  position: number
  of: number
  count: number
  last_seen: number
  /** The hop's hash also fits another repeater. */
  ambiguous: boolean
}

export interface ReachedNode {
  key: string
  name: string
  type: number
  last_seen: number
  count: number
  ambiguous: boolean
  via: ReachedVia[]
}

/** GET /contacts/{key}/reached-through. */
export interface ReachedThrough {
  public_key: string
  nodes: ReachedNode[]
}
