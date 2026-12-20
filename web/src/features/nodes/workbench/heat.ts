// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

// Hour-of-day by day grids for the heatmaps. Pure: the component draws them.

import { median } from '../repeater/perf/series'
import { localHour } from './compare'

export interface HeatSample {
  ts: number
  v: number
}

export interface HeatCell {
  /** Index into HeatGrid.days. */
  day: number
  hour: number
  /** Median of the samples in that hour; null when there are none. */
  value: number | null
  n: number
}

export interface HeatGrid {
  /** Start of each day shown, oldest first. */
  days: number[]
  /** days.length * 24 cells, row by row. */
  cells: HeatCell[]
}

export interface HeatOpts {
  hourOf?: (ts: number) => number
  dayStart?: (ts: number) => number
}

const localDayStart = (ts: number): number => new Date(ts).setHours(0, 0, 0, 0)

/** One cell per hour of each day touched by [from, to); a cell is the median of the samples inside it. */
export function hourDayGrid(samples: HeatSample[], range: { from: number; to: number }, o: HeatOpts = {}): HeatGrid {
  const hourOf = o.hourOf ?? localHour
  const dayStart = o.dayStart ?? localDayStart
  const days: number[] = []
  for (let d = dayStart(range.from); d < range.to; d = dayStart(d + 30 * 3_600_000)) days.push(d)
  const index = new Map(days.map((d, i) => [d, i]))
  const buckets: number[][] = days.flatMap(() => Array.from({ length: 24 }, () => [] as number[]))
  for (const s of samples) {
    if (s.ts < range.from || s.ts >= range.to) continue
    const i = index.get(dayStart(s.ts))
    if (i !== undefined) buckets[i * 24 + hourOf(s.ts)].push(s.v)
  }
  return { days, cells: buckets.map((xs, k) => ({ day: Math.floor(k / 24), hour: k % 24, value: median(xs), n: xs.length })) }
}

export function cellOf(g: HeatGrid, day: number, hour: number): HeatCell {
  return g.cells[day * 24 + hour]
}

/** Median of each hour of day over all days: which hours are always higher. */
export function hourProfile(g: HeatGrid): (number | null)[] {
  return Array.from({ length: 24 }, (_, h) => median(g.cells.filter((c) => c.hour === h && c.value !== null).map((c) => c.value as number)))
}

/** Lowest and highest cell value, or null for an empty grid. */
export function rangeOf(g: HeatGrid): [number, number] | null {
  const vs = g.cells.flatMap((c) => (c.value === null ? [] : [c.value]))
  return vs.length ? [Math.min(...vs), Math.max(...vs)] : null
}

/** The cell a time falls in, or null when it is outside the grid. */
export function cellAt(g: HeatGrid, ts: number, o: HeatOpts = {}): { day: number; hour: number } | null {
  const dayStart = o.dayStart ?? localDayStart
  const day = g.days.indexOf(dayStart(ts))
  return day < 0 ? null : { day, hour: (o.hourOf ?? localHour)(ts) }
}

/** Light-to-dark blue for t in [0, 1]; lightness falls steadily so order reads without hue. */
export function sequentialShade(t: number): string {
  const x = Math.min(1, Math.max(0, t))
  const l = 88 - 58 * x // 88 % to 30 % lightness
  return `hsl(205 70% ${l.toFixed(0)}%)`
}
