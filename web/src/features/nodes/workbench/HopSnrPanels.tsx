// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useId, useState } from 'react'
import { absoluteTime, relativeTime } from '../../../lib/format'
import { hopSeries, type HopPanel, type HopReading, type HopSeries } from './remoteModel'
import type { HopSegment } from '../../../api/remoteTypes'
import { useCrosshair } from './page/crosshair'
import { useSvgPointer } from './page/useSvgPointer'

const FWD = '#34d399' // emerald-400, towards the repeater
const REV = '#38bdf8' // sky-400, back towards my radio

const W = 320
const H = 132
const L = 34
const R = 8
const T = 8
const B = 20

const signed = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}`
const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

function reading(arrow: '→' | '←', r: HopReading | null, now: number): string {
  if (!r) return `${arrow} no reading`
  return `${arrow} ${signed(r.snr)} dB${r.margin === null ? '' : `, margin ${signed(r.margin)}`} (${relativeTime(r.ts, now)})`
}

/** One hop: SNR over time in both directions, on the scale shared by every hop, with the decode limit. */
function Panel({ panel, s, now, onBrush }: { panel: HopPanel; s: HopSeries; now: number; onBrush?: (a: number, b: number) => void }) {
  const uid = useId().replace(/:/g, '')
  const cross = useCrosshair()
  const pointer = useSvgPointer({ viewW: W, left: L, right: R, from: s.from, to: s.to, onBrush })
  const x = (ts: number) => L + ((ts - s.from) / Math.max(1, s.to - s.from)) * (W - L - R)
  const y = (v: number) => T + (1 - (v - s.yMin) / (s.yMax - s.yMin)) * (H - T - B)
  const step = s.yMax - s.yMin > 30 ? 10 : 5
  const ticks: number[] = []
  for (let v = Math.ceil(s.yMin / step) * step; v <= s.yMax; v += step) ticks.push(v)
  const line = (pick: 'fwd' | 'rev') => {
    const pts = panel.points.filter((p) => p[pick] !== null)
    return pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.ts).toFixed(1)} ${y(p[pick] as number).toFixed(1)}`).join('')
  }
  const covered = panel.points.length > 0
  // Many readings are drawn as lines with small marks, few with larger ones.
  const r = panel.points.length > 40 ? 1.7 : 2.8
  return (
    <figure className="rounded-md border border-zinc-800 bg-zinc-950/50 p-2" data-panel={panel.index}>
      <figcaption className="mb-1">
        <span className="block text-sm font-semibold text-zinc-100">
          Hop {panel.index + 1}: {panel.title}
        </span>
        <span className="block text-xs text-zinc-300">{reading('→', panel.latest.fwd, now)}</span>
        <span className="block text-xs text-zinc-300">{reading('←', panel.latest.rev, now)}</span>
      </figcaption>
      {covered ? (
        <svg
          role="img"
          viewBox={`0 0 ${W} ${H}`}
          width="100%"
          className="block cursor-crosshair touch-pan-y"
          {...pointer.props}
          aria-label={`SNR on hop ${panel.index + 1}, ${panel.title}: ${panel.points.length} trace ${panel.points.length === 1 ? 'reading' : 'readings'}. Forward, towards the repeater, solid line with circles. Back, dashed line with squares.${s.limitDb === null ? '' : ` Decode limit ${s.limitDb} dB.`}`}
        >
          <defs>
            <pattern id={`${uid}-below`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <line x1="0" y1="0" x2="0" y2="6" stroke="#f87171" strokeWidth="1" opacity="0.5" />
            </pattern>
          </defs>
          {ticks.map((v) => (
            <g key={v}>
              <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="#27272a" />
              <text x={L - 4} y={y(v) + 4} fontSize={10} textAnchor="end" fill="#a1a1aa">
                {v}
              </text>
            </g>
          ))}
          {s.limitDb !== null && (
            <g data-testid="decode-limit">
              <rect x={L} y={y(s.limitDb)} width={W - L - R} height={Math.max(0, H - B - y(s.limitDb))} fill={`url(#${uid}-below)`} />
              <line x1={L} x2={W - R} y1={y(s.limitDb)} y2={y(s.limitDb)} stroke="#f87171" strokeWidth={1.5} strokeDasharray="6 3" />
              <text x={W - R - 2} y={y(s.limitDb) - 3} fontSize={10} textAnchor="end" fill="#fca5a5">
                decode limit {s.limitDb} dB
              </text>
            </g>
          )}
          <path d={line('fwd')} fill="none" stroke={FWD} strokeWidth={1.25} />
          <path d={line('rev')} fill="none" stroke={REV} strokeWidth={1.25} strokeDasharray="5 3" />
          {panel.points.map((p, i) => (
            <g key={i}>
              {p.fwd !== null && <circle cx={x(p.ts)} cy={y(p.fwd)} r={r} fill={FWD} />}
              {p.rev !== null && <rect x={x(p.ts) - r} y={y(p.rev) - r} width={2 * r} height={2 * r} fill={REV} />}
            </g>
          ))}
          {cross !== null && cross >= s.from && cross <= s.to && <line data-testid="crosshair" x1={x(cross)} x2={x(cross)} y1={T} y2={H - B} stroke="#e4e4e7" strokeWidth={1} strokeDasharray="2 2" pointerEvents="none" />}
          {pointer.brushing && <rect x={x(Math.min(pointer.brushing.a, pointer.brushing.b))} y={T} width={Math.abs(x(pointer.brushing.b) - x(pointer.brushing.a))} height={H - T - B} fill="#34d399" fillOpacity={0.15} stroke="#34d399" strokeOpacity={0.5} pointerEvents="none" />}
          <text x={L} y={H - 5} fontSize={10} fill="#a1a1aa">
            {day(s.from)}
          </text>
          <text x={W - R} y={H - 5} fontSize={10} textAnchor="end" fill="#a1a1aa">
            {day(s.to)}
          </text>
        </svg>
      ) : (
        <p className="rounded bg-zinc-900 px-2 py-6 text-center text-xs text-zinc-300" data-testid="no-coverage">
          No trace in this range covered this hop, so there is no reading. Run a trace through the route to measure it.
        </p>
      )}
    </figure>
  )
}

function Legend() {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-zinc-300" aria-label="Legend">
      <li className="flex items-center gap-1.5">
        <svg width="26" height="10" aria-hidden="true">
          <line x1="0" y1="5" x2="26" y2="5" stroke={FWD} strokeWidth="2" />
          <circle cx="13" cy="5" r="3" fill={FWD} />
        </svg>
        → heard by the next node, towards the repeater
      </li>
      <li className="flex items-center gap-1.5">
        <svg width="26" height="10" aria-hidden="true">
          <line x1="0" y1="5" x2="26" y2="5" stroke={REV} strokeWidth="2" strokeDasharray="5 3" />
          <rect x="10.5" y="2.5" width="5" height="5" fill={REV} />
        </svg>
        ← heard by the previous node, back towards my radio
      </li>
    </ul>
  )
}

const MAX_ROWS = 30

/** The same readings as a table, newest first; it wraps instead of scrolling sideways. */
function HopTable({ s, now }: { s: HopSeries; now: number }) {
  const rows = s.panels
    .flatMap((p) => p.points.map((pt) => ({ hop: p.index + 1, title: p.title, ...pt })))
    .sort((a, b) => b.ts - a.ts || a.hop - b.hop)
  if (rows.length === 0) return <p className="text-sm text-zinc-300">No trace in this range covered any hop of this route.</p>
  const cell = (snr: number | null, margin: number | null) => (snr === null ? 'no reading' : `${signed(snr)} dB${margin === null ? '' : ` (margin ${signed(margin)})`}`)
  return (
    <div>
      <table className="w-full table-fixed text-left text-xs text-zinc-200" data-testid="hop-table">
        <caption className="sr-only">SNR readings per hop, newest first</caption>
        <thead className="text-zinc-300">
          <tr>
            <th scope="col" className="w-[24%] py-1 pr-2 font-semibold">Time</th>
            <th scope="col" className="w-[10%] py-1 pr-2 font-semibold">Hop</th>
            <th scope="col" className="py-1 pr-2 font-semibold">→ towards repeater</th>
            <th scope="col" className="py-1 font-semibold">← back</th>
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, MAX_ROWS).map((r, i) => (
            <tr key={i} className="border-t border-zinc-800 align-top">
              <td className="py-1 pr-2" title={absoluteTime(r.ts)}>{relativeTime(r.ts, now)}</td>
              <td className="py-1 pr-2" title={r.title}>{r.hop}</td>
              <td className="break-words py-1 pr-2">{cell(r.fwd, r.fwdMargin)}</td>
              <td className="break-words py-1">{cell(r.rev, r.revMargin)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > MAX_ROWS && <p className="mt-1 text-xs text-zinc-300">Newest {MAX_ROWS} of {rows.length} readings.</p>}
    </div>
  )
}

/** Small multiples: one panel per hop of the route on a common scale, with a table view of the same readings. */
export function HopSnrPanels({ segments, from, to, limitDb, sf, now, onBrush }: { segments: HopSegment[]; from: number; to: number; limitDb: number | null; sf: number | null; now: number; onBrush?: (a: number, b: number) => void }) {
  const [table, setTable] = useState(false)
  const s = hopSeries(segments, { from, to, limitDb, sf })
  return (
    <div className="space-y-2" data-testid="hop-panels">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Legend />
        <button type="button" aria-pressed={table} onClick={() => setTable((v) => !v)} className="rounded-md border border-zinc-600 px-2.5 py-1 text-xs font-medium text-zinc-100 hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-emerald-400">
          {table ? 'Show charts' : 'Show as table'}
        </button>
      </div>
      <p className="text-xs text-zinc-300">All hops share one scale{limitDb === null ? '' : `, from ${s.yMin} to ${s.yMax} dB, with the decode limit for this radio's spreading factor`}. Readings come from traces; {limitDb === null ? 'this radio has no decode limit, so no margin is shown' : 'margin is dB above the decode limit'}.</p>
      {table ? (
        <HopTable s={s} now={now} />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {s.panels.map((p) => (
            <Panel key={p.index} panel={p} s={s} now={now} onBrush={onBrush} />
          ))}
        </div>
      )}
    </div>
  )
}
