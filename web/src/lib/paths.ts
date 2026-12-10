// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { PathHop } from '../api/types'

/** The node was guessed from distance or recency, or is not known at all. */
export function isUncertain(h: PathHop): boolean {
  return h.by === 'recent' || h.by === 'distance' || h.by === 'unknown'
}

export function hopLabel(h: PathHop): string {
  return h.name || h.hash
}

export function hopCountLabel(n: number): string {
  return n === 0 ? 'direct' : `${n} hop${n === 1 ? '' : 's'}`
}
