// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { RouteHistory, RouteHistoryEntry } from '../../../../api/remoteTypes'
import type { Marker } from '../../../../api/types'
import { buildDirectRows, type BuildInput, type DirectRow } from '../direct/model'
import { KIND_STYLE, markerAt, markerTag } from '../markers'
import { chainLabel } from '../remoteModel'

/** The stored route in force at time `t`: the entry first seen at or before t and not yet replaced. Null before the first recorded route. */
export function routeAt(h: RouteHistory | undefined | null, t: number): RouteHistoryEntry | null {
  if (!h) return null
  let found: RouteHistoryEntry | null = null
  for (const e of h.routes) if (e.first_seen <= t && (e.until === null || t < e.until)) found = e
  return found
}

/**
 * The Direct lane as it stood at time `t`: the same rows as the live lane,
 * built from the readings taken at or before t (and no earlier than `from`),
 * with ages and "stale" measured at t. Reads stored samples only.
 */
export function rowsAsOf(inp: Omit<BuildInput, 'from' | 'to' | 'now'>, from: number, t: number): DirectRow[] {
  return buildDirectRows({ ...inp, from: Math.min(from, t), to: t, now: t })
}

export type TickKind = 'marker' | 'reboot' | 'route'
export interface Tick {
  kind: TickKind
  at: number
  /** Words for a screen reader and a tooltip. */
  label: string
  /** Short mark drawn on the band: the marker tag (A12), "R" for a reboot, a route letter is not used. */
  mark: string
}

/** Events to mark on the timeline: operator markers, reboots, and route changes (the first recorded route is not a change). Inside [from, to], oldest first. */
export function timelineTicks(o: { markers: Marker[]; reboots: number[]; history?: RouteHistory | null; from: number; to: number }): Tick[] {
  const out: Tick[] = []
  const inside = (t: number) => t >= o.from && t <= o.to
  for (const m of o.markers) {
    const at = markerAt(m)
    if (inside(at)) out.push({ kind: 'marker', at, mark: markerTag(m), label: `Marker ${markerTag(m)}, ${KIND_STYLE[m.kind].word}: ${m.label}` })
  }
  for (const at of o.reboots) if (inside(at)) out.push({ kind: 'reboot', at, mark: 'R', label: 'Reboot (uptime fell)' })
  let prev: RouteHistoryEntry | null = null
  for (const e of o.history?.routes ?? []) {
    if (prev && inside(e.first_seen)) out.push({ kind: 'route', at: e.first_seen, mark: '↔', label: `Route changed from ${chainLabel(prev)} to ${chainLabel(e)}` })
    prev = e
  }
  return out.sort((a, b) => a.at - b.at || a.kind.localeCompare(b.kind))
}

/** The next event after (dir 1) or before (dir -1) time `t`; null at the end. */
export function nextTick(ticks: Tick[], t: number, dir: 1 | -1): Tick | null {
  if (dir === 1) return ticks.find((k) => k.at > t) ?? null
  for (let i = ticks.length - 1; i >= 0; i--) if (ticks[i]!.at < t) return ticks[i]!
  return null
}

/** Within this many ms of the end the playhead counts as "now". */
const LIVE_EDGE_MS = 5_000

/** A playhead inside the range; null (live) at or near the end and for no playhead. */
export function clampCursor(c: number | null, r: { from: number; to: number }): number | null {
  if (c === null) return null
  if (c >= r.to - LIVE_EDGE_MS) return null
  return Math.max(r.from, c)
}

/** Move the playhead one step of `share` of the range; from live it starts at the end. */
export function stepCursor(c: number | null, r: { from: number; to: number }, dir: 1 | -1, share: number): number | null {
  const at = c ?? r.to
  return clampCursor(at + dir * share * (r.to - r.from), r)
}

const stamp = (t: number) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
/** "as of Dec 18, 21:40". */
export const asOfLabel = (t: number): string => `as of ${stamp(t)}`
