// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { NodeTypeName } from '../api/types'

export const NODE_TYPES: { value: number; name: NodeTypeName; label: string }[] = [
  { value: 1, name: 'chat', label: 'Companion' },
  { value: 2, name: 'repeater', label: 'Repeater' },
  { value: 3, name: 'room', label: 'Room server' },
  { value: 4, name: 'sensor', label: 'Sensor' },
]

export function typeNameOf(t: number | string): NodeTypeName {
  if (typeof t === 'string') {
    return (['chat', 'repeater', 'room', 'sensor'] as const).includes(t as 'chat') ? (t as NodeTypeName) : 'unknown'
  }
  return NODE_TYPES.find((x) => x.value === t)?.name ?? 'unknown'
}

export function typeLabel(t: number | string): string {
  const n = typeNameOf(t)
  return NODE_TYPES.find((x) => x.name === n)?.label ?? 'Unknown'
}

/** Hex colours per node type for map/graph rendering. */
export const NODE_COLOR: Record<NodeTypeName, string> = {
  chat: '#38bdf8', // sky-400
  repeater: '#34d399', // emerald-400
  room: '#a78bfa', // violet-400
  sensor: '#fbbf24', // amber-400
  unknown: '#a1a1aa', // zinc-400
}

export const NODE_BADGE: Record<NodeTypeName, string> = {
  chat: 'bg-sky-500/10 text-sky-300 ring-sky-500/30',
  repeater: 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/30',
  room: 'bg-violet-500/10 text-violet-300 ring-violet-500/30',
  sensor: 'bg-amber-500/10 text-amber-300 ring-amber-500/30',
  unknown: 'bg-zinc-800 text-zinc-300 ring-zinc-700',
}

export function isRelay(t: number): boolean {
  return t === 2 || t === 3
}

/** Where a repeater or room server is managed: its node page, Manage tab. */
export function manageHref(key: string): string {
  return `/nodes/${key}/admin`
}

/** Split a contact out_path hex string into per-hop prefixes. */
export function splitPath(hex: string, hopBytes = 1): string[] {
  const out: string[] = []
  const w = hopBytes * 2
  for (let i = 0; i + w <= hex.length; i += w) out.push(hex.slice(i, i + w))
  return out
}

/** Split a comma-separated hop list (packets, adverts). */
export function splitHops(path: string | null | undefined): string[] {
  if (!path) return []
  return path.split(',').map((s) => s.trim()).filter(Boolean)
}

/** Route type numbers from the packet header. */
export const ROUTE_NAMES: Record<number, string> = {
  0: 'TRANSPORT_FLOOD',
  1: 'FLOOD',
  2: 'DIRECT',
  3: 'TRANSPORT_DIRECT',
}

export const PAYLOAD_TYPES: { value: number; name: string }[] = [
  { value: 0, name: 'REQ' },
  { value: 1, name: 'RESPONSE' },
  { value: 2, name: 'TXT_MSG' },
  { value: 3, name: 'ACK' },
  { value: 4, name: 'ADVERT' },
  { value: 5, name: 'GRP_TXT' },
  { value: 6, name: 'GRP_DATA' },
  { value: 7, name: 'ANON_REQ' },
  { value: 8, name: 'PATH' },
  { value: 9, name: 'TRACE' },
  { value: 10, name: 'MULTIPART' },
  { value: 11, name: 'CONTROL' },
  { value: 15, name: 'RAW_CUSTOM' },
]

export function payloadTypeName(t: number): string {
  if (t === -1) return 'UNPARSEABLE'
  return PAYLOAD_TYPES.find((x) => x.value === t)?.name ?? 'UNKNOWN'
}
