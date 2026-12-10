// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { Packet, PathHop } from '../../api/types'
import { isUncertain } from '../../lib/paths'

/** A vertex of a packet's route. `id` is a full public key, or "?<hash>" for a
 * hop that matches no known relay (the topology graph uses the same ids). */
export interface RoutePoint {
  id: string
  ambiguous?: boolean
}

const TRANSPORT_FLOOD = 0
const FLOOD = 1
const ADVERT = 4

function point(h: PathHop): RoutePoint {
  const id = h.key ?? `?${h.hash}`
  return isUncertain(h) && h.key ? { id, ambiguous: true } : { id }
}

function dedupe(points: RoutePoint[]): RoutePoint[] {
  return points.filter((p, i) => i === 0 || p.id !== points[i - 1].id)
}

/** The route a heard packet travelled, ending at this radio. Empty when there
 * is nothing to draw. A direct-routed packet's path lists the hops still to
 * come rather than those travelled, so only zero-hop adverts are drawn. */
export function packetRoute(p: Pick<Packet, 'route_type' | 'payload_type' | 'resolved' | 'origin'>, selfKey: string): RoutePoint[] {
  const hops = p.resolved ?? []
  const flood = p.route_type === FLOOD || p.route_type === TRANSPORT_FLOOD
  if (!flood && !(p.payload_type === ADVERT && hops.length === 0)) return []
  const points = dedupe([...(p.origin ? [{ id: p.origin }] : []), ...hops.map(point), { id: selfKey }])
  return points.length >= 2 ? points : []
}

/** A trace leaves this radio, visits each hop in order and returns. */
export function traceRoute(hops: PathHop[], selfKey: string): RoutePoint[] {
  if (hops.length === 0) return []
  return dedupe([{ id: selfKey }, ...hops.map(point), { id: selfKey }])
}
