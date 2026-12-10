// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { Packet } from '../../api/types'
import { hopLabel } from '../../lib/paths'

export interface PacketFilters {
  /** Matches a node on the path or the sender, by name, hash or key prefix. */
  node: string
  minHops: string
  maxHops: string
  minSnr: string
}

export const NO_FILTERS: PacketFilters = { node: '', minHops: '', maxHops: '', minSnr: '' }

export function matchesFilters(p: Packet, f: PacketFilters, originName = ''): boolean {
  const num = (s: string) => (s.trim() === '' || Number.isNaN(Number(s)) ? null : Number(s))
  const hops = p.resolved ?? []
  const min = num(f.minHops)
  const max = num(f.maxHops)
  const snr = num(f.minSnr)
  if (min !== null && hops.length < min) return false
  if (max !== null && hops.length > max) return false
  if (snr !== null && (p.snr === null || p.snr < snr)) return false
  const q = f.node.trim().toLowerCase()
  if (!q) return true
  return (
    originName.toLowerCase().includes(q) ||
    !!p.origin?.startsWith(q) ||
    hops.some((h) => hopLabel(h).toLowerCase().includes(q) || h.hash.startsWith(q) || !!h.key?.startsWith(q))
  )
}

export interface PacketGroup {
  hash: string
  /** Newest first, as the lists are. */
  copies: Packet[]
  /** The first copy heard. */
  first: Packet
}

/** One entry per packet hash, in the order of each hash's newest copy. */
export function groupByHash(packets: Packet[]): PacketGroup[] {
  const groups = new Map<string, Packet[]>()
  for (const p of packets) {
    const g = groups.get(p.hash)
    if (g) g.push(p)
    else groups.set(p.hash, [p])
  }
  return [...groups].map(([hash, copies]) => ({ hash, copies, first: copies.reduce((a, b) => (b.received_at < a.received_at ? b : a)) }))
}
