// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useSyncExternalStore } from 'react'

/**
 * The time the pointer is over on any time chart of the page, Unix ms, or null.
 * Recharts charts also link through a shared `syncId`; this store carries the
 * same time to the charts that are plain SVG (hop panels, route band, sparklines).
 */
let current: number | null = null
const subs = new Set<() => void>()

export const getCrosshair = (): number | null => current
export function setCrosshair(t: number | null): void {
  if (t === current) return
  current = t
  subs.forEach((s) => s())
}
export function subscribeCrosshair(fn: () => void): () => void {
  subs.add(fn)
  return () => subs.delete(fn)
}
/** The linked crosshair time; re-renders when it moves. */
export const useCrosshair = (): number | null => useSyncExternalStore(subscribeCrosshair, getCrosshair, getCrosshair)

/** Where `t` falls along an axis [from, to] as 0..1; null when unset, outside, or the axis is empty. */
export function crosshairFraction(t: number | null, from: number, to: number): number | null {
  if (t === null || to <= from || t < from || t > to) return null
  return (t - from) / (to - from)
}

/** The time at a fraction of an axis, clamped to it. */
export const timeAtFraction = (f: number, from: number, to: number): number => from + Math.min(1, Math.max(0, f)) * (to - from)

/** One id for the Recharts charts of one repeater's page, so their crosshairs move together. */
export const syncIdFor = (key: string): string => `rep-${key}`

/**
 * The time under a pointer on a plot drawn in an SVG viewBox of width `viewW`
 * whose plot area runs from `left` to `viewW - right` (viewBox units) and is
 * shown scaled to `rect`. Clamped to [from, to]; null when the rect is empty.
 */
export function svgTime(clientX: number, rect: { left: number; width: number }, viewW: number, left: number, right: number, from: number, to: number): number | null {
  if (rect.width <= 0) return null
  const vx = ((clientX - rect.left) / rect.width) * viewW
  return timeAtFraction((vx - left) / Math.max(1, viewW - left - right), from, to)
}
