// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { DirectSignal } from '../../api/types'
import { clockTime } from '../../lib/format'

const W = 200
const H = 40
const PAD = 4

/** One series, so no legend: the card names it and states the range. Each point
 * has a native tooltip. */
export function Sparkline({ signal, from, to }: { signal: DirectSignal; from: number; to: number }) {
  const lo = Math.min(signal.min_snr, signal.max_snr - 4)
  const x = (ts: number) => PAD + ((ts - from) / Math.max(1, to - from)) * (W - 2 * PAD)
  const y = (v: number) => H - PAD - ((v - lo) / (signal.max_snr - lo || 1)) * (H - 2 * PAD)
  const pts = signal.series.map((b) => ({ ...b, x: x(b.ts), y: y(b.snr) }))
  const last = pts[pts.length - 1]
  if (!last) return null
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-10 w-full text-emerald-400" role="img" aria-label={`Signal-to-noise ratio over time, ${signal.min_snr} to ${signal.max_snr} dB`}>
      <polyline points={pts.map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={last.x} cy={last.y} r="3" fill="currentColor" />
      {pts.map((p) => (
        <circle key={p.ts} cx={p.x} cy={p.y} r="6" fill="transparent">
          <title>{`${clockTime(p.ts)}: ${p.snr.toFixed(1)} dB (${p.count} packet${p.count === 1 ? '' : 's'})`}</title>
        </circle>
      ))}
    </svg>
  )
}
