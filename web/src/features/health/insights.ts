// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { Packet, PathHop } from '../../api/types'

export interface EchoRow {
  path: string
  hops: PathHop[]
  copies: { id: number; after: number; snr: number | null }[]
}

/** Groups copies of one packet by relay path, in order of first arrival. span
 * is the time axis length in ms. */
export function echoRows(copies: Packet[]): { rows: EchoRow[]; span: number } {
  const sorted = [...copies].sort((a, b) => a.received_at - b.received_at || a.id - b.id)
  const first = sorted[0]?.received_at ?? 0
  const rows = new Map<string, EchoRow>()
  for (const c of sorted) {
    let row = rows.get(c.path)
    if (!row) {
      row = { path: c.path, hops: c.resolved ?? [], copies: [] }
      rows.set(c.path, row)
    }
    row.copies.push({ id: c.id, after: c.received_at - first, snr: c.snr })
  }
  const last = sorted[sorted.length - 1]?.received_at ?? 0
  return { rows: [...rows.values()], span: Math.max(100, last - first) }
}

export const SECTOR_DEG = 30

/** The farthest node heard in each 30° sector, in km; 0 where none was. */
export function sectorRanges(nodes: { km: number; bearing: number }[]): number[] {
  const out = new Array<number>(360 / SECTOR_DEG).fill(0)
  for (const n of nodes) {
    const i = Math.floor((((n.bearing % 360) + 360) % 360) / SECTOR_DEG)
    out[i] = Math.max(out[i]!, n.km)
  }
  return out
}

/** A round number at or above a distance, in whatever unit it is in, for the outer ring. */
export function niceRange(distance: number): number {
  if (distance <= 1) return 1
  const step = 10 ** Math.floor(Math.log10(distance))
  for (const m of [1, 2, 3, 5, 10]) if (distance <= m * step) return m * step
  return 10 * step
}

/** Position on a polar plot: bearing clockwise from north, radius 0..r. */
export function polar(cx: number, cy: number, r: number, bearing: number): [number, number] {
  const a = (bearing * Math.PI) / 180
  return [cx + r * Math.sin(a), cy - r * Math.cos(a)]
}
