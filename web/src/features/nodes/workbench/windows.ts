// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { Marker } from '../../../api/types'
import { windowAround, type Win } from './compare'
import { markerAt } from './markers'

const D = 86_400_000

export type WindowMode = 'marker' | 'custom'

/** How windows A (before) and B (after) are chosen. */
export interface WindowSetup {
  mode: WindowMode
  /** Marker the windows are built around (mode "marker"). */
  markerId: number | null
  /** Span each side of the marker, in days. */
  spanDays: number
  /** The windows used in mode "custom". */
  a: Win
  b: Win
  /** Compare only the hours of day both windows have readings in. */
  sameHours: boolean
}

/** Newest antenna marker, else newest marker, else two custom weeks. */
export function defaultSetup(markers: Marker[], now: number): WindowSetup {
  const newest = (ms: Marker[]) => [...ms].sort((x, y) => markerAt(y) - markerAt(x))[0]
  const m = newest(markers.filter((x) => x.kind === 'antenna')) ?? newest(markers)
  return {
    mode: m ? 'marker' : 'custom',
    markerId: m?.id ?? null,
    spanDays: 7,
    a: { from: now - 14 * D, to: now - 7 * D },
    b: { from: now - 7 * D, to: now },
    sameHours: false,
  }
}

/** The two windows a setup stands for, or null when its marker no longer exists. */
export function resolveWindows(s: WindowSetup, markers: Marker[], now: number): { a: Win; b: Win } | null {
  if (s.mode === 'custom') return { a: s.a, b: s.b }
  const m = markers.find((x) => x.id === s.markerId)
  return m ? windowAround(markerAt(m), s.spanDays * D, now) : null
}

/** Why a window cannot be used, or null. */
export function windowProblem(w: Win, name: string): string | null {
  return Number.isFinite(w.from) && Number.isFinite(w.to) && w.to > w.from ? null : `Window ${name} must end after it starts`
}
