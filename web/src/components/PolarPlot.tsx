// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { distanceIn, type UnitSystem } from '../lib/format'
import { niceRange, polar, SECTOR_DEG, sectorRanges } from '../features/health/insights'

/** Marker shapes: a second channel besides colour. */
export type PolarShape = 'circle' | 'square' | 'diamond' | 'triangle' | 'ring'

export interface PolarPoint {
  id: string
  /** Distance from the centre, km. */
  km: number
  /** Degrees clockwise from north. */
  bearing: number
  color: string
  shape?: PolarShape
  /** Tooltip and screen-reader text. */
  title: string
  selected?: boolean
}

const S = 320
const C = S / 2
const R = C - 22
const SZ = 5

function Mark({ x, y, color, shape = 'circle' }: { x: number; y: number; color: string; shape?: PolarShape }) {
  const common = { stroke: '#18181b', strokeWidth: 1.5 }
  switch (shape) {
    case 'square':
      return <rect x={x - SZ} y={y - SZ} width={SZ * 2} height={SZ * 2} fill={color} {...common} />
    case 'diamond':
      return <path d={`M${x},${y - SZ - 1} L${x + SZ + 1},${y} L${x},${y + SZ + 1} L${x - SZ - 1},${y} Z`} fill={color} {...common} />
    case 'triangle':
      return <path d={`M${x},${y - SZ - 1} L${x + SZ + 1},${y + SZ} L${x - SZ - 1},${y + SZ} Z`} fill={color} {...common} />
    case 'ring':
      return <circle cx={x} cy={y} r={SZ} fill="none" stroke={color} strokeWidth="2" strokeDasharray="2 2" />
    default:
      return <circle cx={x} cy={y} r={SZ} fill={color} {...common} />
  }
}

/**
 * Bearing-and-distance plot around a centre: rings at a third, two thirds and
 * the full range, a wedge per 30 degree sector reaching its farthest point,
 * one marker per point. Used by Health (nodes heard by my radio) and by the
 * repeater workbench (neighbours of one repeater). With `onSelect` each marker
 * is a keyboard-focusable control.
 */
export function PolarPlot({ points, units, ariaLabel, onSelect }: { points: PolarPoint[]; units: UnitSystem; ariaLabel: string; onSelect?: (id: string) => void }) {
  const farthest = distanceIn(Math.max(...points.map((n) => n.km)), units)
  const max = niceRange(farthest.value)
  const radius = (km: number) => (distanceIn(km, units).value / max) * R
  return (
    <svg viewBox={`0 0 ${S} ${S}`} className="mx-auto w-full max-w-md" role={onSelect ? "group" : "img"} aria-label={`${ariaLabel}, out to ${max} ${farthest.unit}`}>
      {sectorRanges(points).map((km, i) => {
        if (km === 0) return null
        const [x1, y1] = polar(C, C, radius(km), i * SECTOR_DEG)
        const [x2, y2] = polar(C, C, radius(km), (i + 1) * SECTOR_DEG)
        return <path key={i} d={`M${C},${C} L${x1},${y1} A${radius(km)},${radius(km)} 0 0 1 ${x2},${y2} Z`} className="fill-emerald-400/15 stroke-emerald-400/50" />
      })}
      {[1 / 3, 2 / 3, 1].map((f) => (
        <g key={f}>
          <circle cx={C} cy={C} r={R * f} fill="none" className="stroke-zinc-700" />
          <text x={C + 4} y={C - R * f + 12} className="fill-zinc-400 text-[10px]">
            {Number((max * f).toFixed(1))} {farthest.unit}
          </text>
        </g>
      ))}
      {(['N', 'E', 'S', 'W'] as const).map((d, i) => {
        const [x, y] = polar(C, C, R + 12, i * 90)
        return (
          <text key={d} x={x} y={y + 4} textAnchor="middle" className="fill-zinc-400 text-[11px]">
            {d}
          </text>
        )
      })}
      <circle cx={C} cy={C} r="3" className="fill-zinc-100" />
      {points.map((n) => {
        const [x, y] = polar(C, C, radius(n.km), n.bearing)
        const body = (
          <>
            {n.selected && <circle cx={x} cy={y} r={SZ + 5} fill="none" className="stroke-zinc-100" strokeWidth="2" />}
            <Mark x={x} y={y} color={n.color} shape={n.shape} />
            <title>{n.title}</title>
          </>
        )
        return onSelect ? (
          <g
            key={n.id}
            role="button"
            tabIndex={0}
            aria-label={n.title}
            aria-pressed={!!n.selected}
            className="cursor-pointer focus-visible:outline-2 focus-visible:outline-emerald-500"
            onClick={() => onSelect(n.id)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                onSelect(n.id)
              }
            }}
          >
            {body}
          </g>
        ) : (
          <g key={n.id}>{body}</g>
        )
      })}
    </svg>
  )
}
