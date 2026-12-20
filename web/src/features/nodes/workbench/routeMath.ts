// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { marginBand, type MarginBand } from '../../../lib/signal'

/** The smaller of two margins; the known one when only one is known; null when neither is. */
export function weakerSide(a: number | null | undefined, b: number | null | undefined): number | null {
  const known = [a, b].filter((v): v is number => typeof v === 'number' && !Number.isNaN(v))
  return known.length === 0 ? null : Math.min(...known)
}

/** Band of a segment: that of its weaker direction. */
export function segmentBand(fwd: number | null | undefined, ret: number | null | undefined): MarginBand {
  return marginBand(weakerSide(fwd, ret))
}
