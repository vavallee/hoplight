// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useCrosshair } from '../page/crosshair'
import { bandColor } from '../RouteStrip'
import { marginBand } from '../../../../lib/signal'
import type { SparkPoint } from './model'

const W = 120
const H = 28
const PAD = 3

/**
 * Margin of the weaker direction over the range, one point per bucket. The
 * dashed line is the decode limit (margin 0). No reading in the range draws
 * the words "no data", never a flat line.
 */
export function SnrSparkline({ points, from, to, className }: { points: SparkPoint[]; from: number; to: number; className?: string }) {
  const cross = useCrosshair()
  if (points.length === 0)
    return (
      <p className={className ?? 'text-xs text-zinc-400'} role="img" aria-label="no data in this range">
        no data
      </p>
    )
  const lo = Math.min(-2, ...points.map((p) => p.v))
  const hi = Math.max(12, ...points.map((p) => p.v))
  const x = (t: number) => PAD + ((t - from) / Math.max(1, to - from)) * (W - 2 * PAD)
  const y = (v: number) => H - PAD - ((v - lo) / (hi - lo)) * (H - 2 * PAD)
  const last = points[points.length - 1]!
  const path = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.ts).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ')
  const lvl = last.v >= 0 ? `${last.v.toFixed(1)} dB over the limit` : `${(-last.v).toFixed(1)} dB under the limit`
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={className ?? 'block h-7 w-full'} role="img" aria-label={`Margin of the weaker direction over the range, ${points.length} points, latest ${lvl}`} preserveAspectRatio="none">
      <line x1="0" x2={W} y1={y(0)} y2={y(0)} stroke="#a1a1aa" strokeWidth="1" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
      <path d={path} fill="none" stroke="#d4d4d8" strokeWidth="1.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      {cross !== null && cross >= from && cross <= to && <line x1={x(cross)} x2={x(cross)} y1={0} y2={H} stroke="#e4e4e7" strokeWidth="1" strokeDasharray="2 2" vectorEffect="non-scaling-stroke" />}
      <circle cx={x(last.ts)} cy={y(last.v)} r="2.6" fill={bandColor(marginBand(last.v))} stroke="#18181b" strokeWidth="1" />
    </svg>
  )
}
