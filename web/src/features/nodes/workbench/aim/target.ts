// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { Reachability, TraceRequest } from '../../../../api/types'
import type { DirectRow } from '../direct/model'
import type { Target } from './model'
import { traceHashSize, traceRelayHash } from '../traceHash'

/** The `sel` value in the URL that means "my radio's link to this repeater" (a neighbour is a hex hash or key, so this cannot clash). */
export const RADIO_SEL = 'radio'

const same = (a: string, b: string) => {
  const x = a.toLowerCase()
  const y = b.toLowerCase()
  return x !== '' && y !== '' && (x.startsWith(y) || y.startsWith(x))
}

/**
 * The link being aimed at. The URL selection wins when it names a neighbour
 * (or my radio of a direct repeater); otherwise the first row, which the caller
 * sorts weakest first, skipping neighbours never heard while any was; otherwise
 * my radio when the repeater is direct.
 */
export function chooseTarget(a: { sel: string | null; rows: DirectRow[]; direct: boolean; repeaterKey: string; radioName: string }): Target | null {
  const radio: Target | null = a.direct ? { kind: 'radio', key: a.repeaterKey, name: a.radioName } : null
  if (a.sel === RADIO_SEL && radio) return radio
  const peer = (r: DirectRow): Target => ({ kind: 'peer', key: r.key, name: r.name })
  if (a.sel && a.sel !== RADIO_SEL) {
    const hit = a.rows.find((r) => same(r.key, a.sel!))
    if (hit) return peer(hit)
  }
  const first = a.rows.find((r) => !r.neverHeard) ?? a.rows[0]
  return first ? peer(first) : radio
}

export type TracePlan = { ok: true; relays: number; req: TraceRequest } | { ok: false; problem: string }

/**
 * The trace that measures the target. A neighbour X of repeater R is measured by
 * [relays, R, X, R, relays reversed] with `target` X and `via` the relays, so the
 * server records it as a link of R and applies its pacing. My radio's link is [R]
 * and exists only when R is heard at zero hops.
 */
export function traceFor(target: Target, reach: Reachability | null | undefined): TracePlan {
  if (!reach) return { ok: false, problem: 'The route to this repeater is not loaded yet.' }
  if (reach.route === 'unknown') return { ok: false, problem: 'The route to this repeater is not known, so a trace cannot be aimed.' }
  const hs = traceHashSize(reach.hash_size || 1)
  const hash = (k: string) => k.slice(0, hs * 2)
  const R = hash(reach.public_key)
  if (target.kind === 'radio') {
    if (reach.route !== 'direct') return { ok: false, problem: 'My radio reaches this repeater through relays, so there is no single link of my radio to measure. Choose a neighbour.' }
    return { ok: true, relays: 0, req: { hops: [R], hash_size: hs, target: target.key } }
  }
  const relays = reach.route === 'direct' ? [] : reach.path.map((h) => traceRelayHash(h, hs) ?? '')
  if (reach.route === 'remote' && (relays.length === 0 || relays.length < (reach.hops ?? 0) || relays.some((h) => !h))) return { ok: false, problem: 'A relay on the route has no known hash, so a trace cannot be aimed.' }
  const X = hash(target.key)
  return { ok: true, relays: relays.length, req: { hops: [...relays, R, X, R, ...[...relays].reverse()], hash_size: hs, target: target.key, via: relays } }
}
