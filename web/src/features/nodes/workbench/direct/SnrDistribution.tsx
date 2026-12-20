// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { boxStats, type BoxStats } from './model'

const W = 320
const LEFT = 8
const ROW_H = 34
const AXIS = 22

interface Series {
  label: string
  values: number[]
}

/**
 * One box per direction on a shared SNR axis: box = quartiles, line = median,
 * whiskers = 5th and 95th percentile. The dashed vertical line is the decode
 * limit. Under five values the values themselves are drawn. Each row says its
 * sample count; a direction with none says "no readings".
 */
export function SnrDistribution({ series, limitDb }: { series: Series[]; limitDb: number | null }) {
  const stats: (BoxStats | null)[] = series.map((s) => boxStats(s.values))
  const all = stats.flatMap((s) => (s ? [s.min, s.max] : []))
  if (limitDb !== null) all.push(limitDb)
  if (all.length === 0) return <p className="text-xs text-zinc-400">No SNR readings in this range.</p>
  const lo = Math.floor(Math.min(...all) - 1)
  const hi = Math.ceil(Math.max(...all) + 1)
  const x = (v: number) => LEFT + ((v - lo) / Math.max(1, hi - lo)) * (W - 2 * LEFT)
  const H = series.length * ROW_H + AXIS
  const step = hi - lo > 30 ? 10 : hi - lo > 14 ? 5 : 2
  const ticks: number[] = []
  for (let t = Math.ceil(lo / step) * step; t <= hi; t += step) ticks.push(t)
  return (
    <figure className="space-y-1">
      <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" role="img" aria-label={`SNR distribution per direction: ${series.map((s, i) => (stats[i] ? `${s.label} median ${stats[i]!.median.toFixed(1)} dB over ${stats[i]!.n} readings` : `${s.label} no readings`)).join('; ')}`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={x(t)} x2={x(t)} y1="0" y2={series.length * ROW_H} stroke="#27272a" />
            <text x={x(t)} y={H - 6} textAnchor="middle" fontSize="9" fill="#a1a1aa">
              {t}
            </text>
          </g>
        ))}
        {series.map((s, i) => {
          const st = stats[i]
          const cy = i * ROW_H + ROW_H / 2 + 2
          return (
            <g key={s.label}>
              {!st && (
                <text x={W / 2} y={cy + 3} textAnchor="middle" fontSize="10" fill="#a1a1aa">
                  no readings
                </text>
              )}
              {st && st.points && st.values.map((v, j) => <circle key={j} cx={x(v)} cy={cy} r="3" fill="#d4d4d8" stroke="#18181b" />)}
              {st && !st.points && (
                <g>
                  <line x1={x(st.p5)} x2={x(st.p95)} y1={cy} y2={cy} stroke="#d4d4d8" strokeWidth="1.5" />
                  <line x1={x(st.p5)} x2={x(st.p5)} y1={cy - 5} y2={cy + 5} stroke="#d4d4d8" strokeWidth="1.5" />
                  <line x1={x(st.p95)} x2={x(st.p95)} y1={cy - 5} y2={cy + 5} stroke="#d4d4d8" strokeWidth="1.5" />
                  <rect x={x(st.q1)} y={cy - 8} width={Math.max(1, x(st.q3) - x(st.q1))} height="16" fill="#3f3f46" stroke="#d4d4d8" strokeWidth="1.5" />
                  <line x1={x(st.median)} x2={x(st.median)} y1={cy - 8} y2={cy + 8} stroke="#34d399" strokeWidth="2.5" />
                </g>
              )}
            </g>
          )
        })}
        {limitDb !== null && (
          <g>
            <line x1={x(limitDb)} x2={x(limitDb)} y1="0" y2={series.length * ROW_H} stroke="#f87171" strokeWidth="1.5" strokeDasharray="4 3" />
          </g>
        )}
      </svg>
      <figcaption className="grid gap-0.5 text-[11px] text-zinc-400">
        {series.map((s, i) => (
          <span key={s.label}>
            <span className="text-zinc-300">{s.label}</span>: {stats[i] ? `${stats[i]!.n} readings, median ${stats[i]!.median.toFixed(1)} dB, middle half ${stats[i]!.q1.toFixed(1)} to ${stats[i]!.q3.toFixed(1)} dB` : 'no readings'}
          </span>
        ))}
        {limitDb !== null && <span>Red dashed line: decode limit, {limitDb.toFixed(1)} dB SNR.</span>}
      </figcaption>
    </figure>
  )
}
