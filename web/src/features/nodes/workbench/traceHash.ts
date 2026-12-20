// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { PathHop } from '../../../api/types'

/** Bytes per hop hash a trace packet can carry (the server and the radio accept only these). */
const TRACE_HASH_SIZES = [1, 2, 4, 8]

/**
 * The trace hash size to use for a route whose stored path uses `pathHashSize` bytes per hop.
 * A path can use 3 bytes, a trace cannot: it takes the next size up.
 */
export function traceHashSize(pathHashSize: number): number {
  const want = Number.isFinite(pathHashSize) ? Math.max(1, pathHashSize) : 1
  return TRACE_HASH_SIZES.find((s) => s >= want) ?? 8
}

/**
 * A relay's hash at the trace's size: cut from its full key when the relay is known, else the stored
 * hash if it already has that size. Null when neither works (an unresolved relay at a different size).
 */
export function traceRelayHash(h: PathHop, size: number): string | null {
  if (h.key) return h.key.slice(0, size * 2).toLowerCase()
  if (h.hash && h.hash.length === size * 2) return h.hash.toLowerCase()
  return null
}
