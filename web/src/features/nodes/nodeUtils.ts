// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { Contact, LPPValue } from '../../api/types'
import { splitPath } from '../../lib/nodes'

export interface OutPathInfo {
  known: boolean
  hops: string[]
  hashSize: number
}

/** Contacts store the radio's encoded path length: hop count in the low 6
 * bits, (hash size - 1) in the top 2 bits; -1 means unknown (messages flood). */
export function decodeOutPath(c: Pick<Contact, 'out_path_len' | 'out_path'>): OutPathInfo {
  if (c.out_path_len < 0 || c.out_path_len === 0xff) return { known: false, hops: [], hashSize: 1 }
  const hashSize = (c.out_path_len >> 6) + 1
  const count = c.out_path_len & 0x3f
  return { known: true, hops: splitPath(c.out_path ?? '', hashSize).slice(0, count), hashSize }
}

/** Parse "a1, b2 c3" / "a1>b2" into hop prefixes; returns an error message
 * when the hops are not equal-size 1..3 byte hex prefixes. */
export function parseHopsInput(input: string): { hops: string[]; error?: string } {
  const hops = input
    .toLowerCase()
    .split(/[\s,>→]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  if (hops.length === 0) return { hops, error: 'Enter at least one hop prefix' }
  for (const h of hops) {
    if (!/^[0-9a-f]+$/.test(h) || h.length % 2 !== 0 || h.length < 2 || h.length > 6) {
      return { hops, error: `"${h}" is not a 1-3 byte hex prefix` }
    }
  }
  if (new Set(hops.map((h) => h.length)).size > 1) return { hops, error: 'All hops must use the same prefix size' }
  if (hops.length * (hops[0].length / 2) > 64) return { hops, error: 'Path is longer than 64 bytes' }
  return { hops }
}

/** LPP values are numbers, or objects for multi-field sensors (GPS, accel). */
export function lppValueText(v: LPPValue): string {
  const val = v.value
  const unit = v.unit ? ` ${v.unit}` : ''
  if (typeof val === 'number') return `${Number.isInteger(val) ? val : val.toFixed(2)}${unit}`
  if (typeof val === 'string' || typeof val === 'boolean') return `${String(val)}${unit}`
  if (val && typeof val === 'object') {
    return Object.entries(val as Record<string, unknown>)
      .map(([k, x]) => `${k}=${typeof x === 'number' ? (Number.isInteger(x) ? x : x.toFixed(4)) : String(x)}`)
      .join(' ')
  }
  return '—'
}

export const SEEN_WINDOWS = [
  { value: '', label: 'Any time' },
  { value: '1h', label: 'Last hour' },
  { value: '6h', label: 'Last 6 hours' },
  { value: '24h', label: 'Last 24 hours' },
  { value: '168h', label: 'Last 7 days' },
  { value: '720h', label: 'Last 30 days' },
]

export const chartTheme = {
  grid: '#27272a', // zinc-800
  axis: '#71717a', // zinc-500
  tooltip: { backgroundColor: '#18181b', border: '1px solid #3f3f46', borderRadius: 6, fontSize: 12, color: '#e4e4e7' },
}
