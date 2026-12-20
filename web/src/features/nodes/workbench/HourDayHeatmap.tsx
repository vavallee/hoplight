// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import clsx from 'clsx'
import { Table2 } from 'lucide-react'
import { useRef, useState, type KeyboardEvent } from 'react'
import type { Marker } from '../../../api/types'
import { marginBand, MARGIN_WORD, type MarginBand } from '../../../lib/signal'
import { cellAt, cellOf, rangeOf, sequentialShade, type HeatGrid } from './heat'
import { markerAt, markerTag, markersIn } from './markers'
import { useMediaQuery } from './useMediaQuery'

/** Fill of each margin band. The band word is in the legend, the cell's label and the readout, and the number is in the cell when there is room. */
const BAND_FILL: Record<Exclude<MarginBand, 'none'>, string> = { solid: '#34d399', thin: '#fcd34d', marginal: '#fb923c', below: '#f87171' }
const BAND_RANGE: Record<Exclude<MarginBand, 'none'>, string> = { solid: '10 dB or more', thin: '3 to 10 dB', marginal: '0 to 3 dB', below: 'below 0 dB' }
const DARK = '#09090b'
const LIGHT = '#fafafa'

const DAY = (ms: number) => new Date(ms).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
const pad = (h: number) => `${String(h).padStart(2, '0')}:00`

export type HeatKind = 'noise' | 'margin'

interface Props {
  title: string
  hint?: string
  grid: HeatGrid
  kind: HeatKind
  unit: string
  digits?: number
  markers?: Marker[]
}

/**
 * Hour of day (columns) by day (rows). A cell is the median of the readings in
 * that hour. Margin cells take the band colour and word; noise cells a
 * light-to-dark scale. Empty cells are dotted. Markers sit on the day axis:
 * the tag by the day they fall on, a tick at the hour, and a dashed line that
 * separates the cells before the marker from those after it. Arrow keys move
 * between cells; the readout under the grid says what the focused cell holds.
 * "Table" lists the same values.
 */
export function HourDayHeatmap({ title, hint, grid, kind, unit, digits = 1, markers }: Props) {
  const wide = useMediaQuery('(min-width: 640px)', true)
  const [table, setTable] = useState(false)
  const [touched, setTouched] = useState(false)
  const [active, setActive] = useState<{ day: number; hour: number }>({ day: Math.max(0, grid.days.length - 1), hour: 12 })
  const refs = useRef(new Map<number, SVGGElement>())
  const range = rangeOf(grid)
  const LABEL = wide ? 84 : 76
  const CW = wide ? 22 : 11
  const CH = wide ? 18 : 15
  const TOP = 16
  const W = LABEL + 24 * CW
  const Hh = TOP + grid.days.length * CH + 2
  const showNumbers = wide

  const words = (v: number | null) => (v === null ? 'no readings' : kind === 'margin' ? `${v.toFixed(digits)} ${unit}, ${MARGIN_WORD[marginBand(v)]}` : `${v.toFixed(digits)} ${unit}`)
  const fill = (v: number | null) => {
    if (v === null) return 'transparent'
    if (kind === 'margin') {
      const b = marginBand(v)
      return b === 'none' ? 'transparent' : BAND_FILL[b]
    }
    return range && range[1] > range[0] ? sequentialShade((v - range[0]) / (range[1] - range[0])) : sequentialShade(0.5)
  }
  const ink = (v: number | null) => {
    if (kind === 'margin' || !range || range[1] === range[0] || v === null) return DARK
    return (v - range[0]) / (range[1] - range[0]) < 0.55 ? DARK : LIGHT
  }
  const label = (day: number, hour: number) => {
    const c = cellOf(grid, day, hour)
    return `${DAY(grid.days[day])}, ${pad(hour)}: ${words(c.value)}${c.n ? `, ${c.n} reading${c.n === 1 ? '' : 's'}` : ''}`
  }
  const move = (day: number, hour: number) => {
    setTouched(true)
    const d = Math.min(grid.days.length - 1, Math.max(0, day))
    const h = Math.min(23, Math.max(0, hour))
    setActive({ day: d, hour: h })
    refs.current.get(d * 24 + h)?.focus()
  }
  const onKey = (e: KeyboardEvent) => {
    const { day, hour } = active
    const step: Record<string, [number, number]> = { ArrowRight: [0, 1], ArrowLeft: [0, -1], ArrowDown: [1, 0], ArrowUp: [-1, 0] }
    if (e.key in step) {
      e.preventDefault()
      move(day + step[e.key][0], hour + step[e.key][1])
    } else if (e.key === 'Home') {
      e.preventDefault()
      move(day, 0)
    } else if (e.key === 'End') {
      e.preventDefault()
      move(day, 23)
    }
  }

  const span: [number, number] = [grid.days[0] ?? 0, (grid.days[grid.days.length - 1] ?? 0) + 25 * 3_600_000]
  const placed = markersIn(markers ?? [], span).flatMap((m) => {
    const at = cellAt(grid, markerAt(m))
    if (!at) return []
    const d = new Date(markerAt(m))
    return [{ m, day: at.day, x: LABEL + (at.hour + d.getMinutes() / 60) * CW }]
  })
  const activeCell = grid.days.length ? cellOf(grid, active.day, active.hour) : null

  return (
    <div className="min-w-0 rounded-md border border-zinc-800 bg-zinc-950/40 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 className="text-xs font-medium text-zinc-200">{title}</h4>
          {hint && <p className="text-[11px] text-zinc-500">{hint}</p>}
        </div>
        <button
          type="button"
          onClick={() => setTable((t) => !t)}
          aria-pressed={table}
          title={table ? 'Show the heatmap' : 'Show the values as a table'}
          className={clsx('shrink-0 rounded p-1 hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-emerald-500', table ? 'text-emerald-400' : 'text-zinc-500')}
        >
          <Table2 className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="sr-only">Table view of {title}</span>
        </button>
      </div>
      {!range ? (
        <p className="flex h-24 items-center justify-center text-xs text-zinc-500">No readings in this range</p>
      ) : table ? (
        <div className="mt-2 max-h-72 overflow-auto rounded border border-zinc-800">
          <table className="w-full text-[11px]">
            <thead className="sticky top-0 bg-zinc-900 text-zinc-400">
              <tr>
                <th className="px-2 py-1 text-left font-medium">Day</th>
                <th className="px-2 py-1 text-left font-medium">Hour</th>
                <th className="px-2 py-1 text-right font-medium">Median ({unit})</th>
                <th className="px-2 py-1 text-right font-medium">Readings</th>
              </tr>
            </thead>
            <tbody className="font-mono text-zinc-300 tabular-nums">
              {[...grid.cells]
                .reverse()
                .filter((c) => c.value !== null)
                .map((c) => (
                  <tr key={`${c.day}-${c.hour}`} className="border-t border-zinc-800/60">
                    <td className="px-2 py-0.5 whitespace-nowrap text-zinc-400">{DAY(grid.days[c.day])}</td>
                    <td className="px-2 py-0.5">{pad(c.hour)}</td>
                    <td className="px-2 py-0.5 text-right">
                      {(c.value as number).toFixed(digits)}
                      {kind === 'margin' && <span className="ml-1 text-zinc-500">{MARGIN_WORD[marginBand(c.value)]}</span>}
                    </td>
                    <td className="px-2 py-0.5 text-right">{c.n}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      ) : (
        <>
          <svg viewBox={`0 0 ${W} ${Hh}`} style={{ maxWidth: W * (wide ? 1.35 : 1.6) }} className="mt-2 block w-full" role="group" aria-label={`${title}. Arrow keys move between cells.`} onKeyDown={onKey}>
            <defs>
              <pattern id={`dots-${title.replace(/\W/g, '')}`} width="4" height="4" patternUnits="userSpaceOnUse">
                <circle cx="2" cy="2" r="0.7" fill="#52525b" />
              </pattern>
            </defs>
            {[0, 6, 12, 18, 23].map((h) => (
              <text key={h} x={LABEL + h * CW + CW / 2} y={10} textAnchor="middle" fontSize="10" fill="#a1a1aa">
                {wide || h % 6 === 0 ? String(h).padStart(2, '0') : ''}
              </text>
            ))}
            {grid.days.map((d, di) => (
              <text key={d} x={LABEL - 4} y={TOP + di * CH + CH / 2 + 3.5} textAnchor="end" fontSize={wide ? 10 : 9} fill="#a1a1aa">
                {new Date(d).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })}
              </text>
            ))}
            {grid.cells.map((c) => {
              const x = LABEL + c.hour * CW
              const y = TOP + c.day * CH
              const isActive = active.day === c.day && active.hour === c.hour
              return (
                <g
                  key={`${c.day}-${c.hour}`}
                  ref={(el) => {
                    if (el) refs.current.set(c.day * 24 + c.hour, el)
                    else refs.current.delete(c.day * 24 + c.hour)
                  }}
                  role="img"
                  aria-label={label(c.day, c.hour)}
                  tabIndex={isActive ? 0 : -1}
                  className="outline-none [&:focus-visible>rect:first-child]:stroke-white [&:focus-visible>rect:first-child]:stroke-2"
                  onFocus={() => { setTouched(true); setActive({ day: c.day, hour: c.hour }) }}
                  onMouseEnter={() => { setTouched(true); setActive({ day: c.day, hour: c.hour }) }}
                >
                  <rect x={x + 0.5} y={y + 0.5} width={CW - 1} height={CH - 1} rx="1.5" fill={c.value === null ? `url(#dots-${title.replace(/\W/g, '')})` : fill(c.value)} stroke={c.value === null ? '#3f3f46' : 'none'} strokeWidth="0.5" />
                  {showNumbers && c.value !== null && (
                    <text x={x + CW / 2} y={y + CH / 2 + 3.5} textAnchor="middle" fontSize="9.5" fill={ink(c.value)} className="pointer-events-none tabular-nums">
                      {Math.round(c.value)}
                    </text>
                  )}
                </g>
              )
            })}
            {placed.map(({ m, day, x }) => {
              const top = TOP + day * CH
              const path = `M ${W} ${top} L ${x} ${top} L ${x} ${top + CH} L ${LABEL} ${top + CH}`
              return (
                <g key={m.id} className="pointer-events-none">
                  <path d={path} fill="none" stroke="#09090b" strokeWidth="4" />
                  <path d={path} fill="none" stroke="#fafafa" strokeWidth="1.75" strokeDasharray="4 2" />
                  <rect x={2} y={top + 2} width={26} height={CH - 4} rx="2" fill="#fafafa" />
                  <text x={15} y={top + CH / 2 + 3.5} textAnchor="middle" fontSize="9.5" fontWeight="700" fill="#09090b">
                    {markerTag(m)}
                  </text>
                </g>
              )
            })}
          </svg>
          <p className="mt-1 min-h-4 text-[11px] text-zinc-300" aria-live="polite">
            {activeCell && touched ? label(active.day, active.hour) : 'Hover or focus a cell for its value'}
          </p>
          <ul className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-400" aria-label={`${title} legend`}>
            {kind === 'margin' ? (
              (Object.keys(BAND_FILL) as (keyof typeof BAND_FILL)[]).map((b) => (
                <li key={b} className="flex items-center gap-1">
                  <span aria-hidden="true" className="inline-block h-3 w-3 rounded-sm" style={{ background: BAND_FILL[b] }} />
                  {MARGIN_WORD[b]} ({BAND_RANGE[b]})
                </li>
              ))
            ) : (
              <li className="flex items-center gap-1.5">
                <span className="font-mono tabular-nums">
                  {range[0].toFixed(digits)} {unit}
                </span>
                <span aria-hidden="true" className="inline-block h-3 w-28 rounded-sm" style={{ background: `linear-gradient(to right, ${sequentialShade(0)}, ${sequentialShade(1)})` }} />
                <span className="font-mono tabular-nums">
                  {range[1].toFixed(digits)} {unit}
                </span>
              </li>
            )}
            <li className="flex items-center gap-1">
              <svg width="12" height="12" aria-hidden="true">
                <rect width="12" height="12" fill="#09090b" stroke="#3f3f46" />
                <circle cx="3" cy="3" r="0.8" fill="#71717a" />
                <circle cx="9" cy="9" r="0.8" fill="#71717a" />
              </svg>
              no readings
            </li>
            {placed.length > 0 && (
              <li className="flex items-center gap-1">
                <svg width="22" height="10" aria-hidden="true">
                  <line x1="1" y1="5" x2="21" y2="5" stroke="#fafafa" strokeWidth="1.75" strokeDasharray="4 2" />
                </svg>
                marker: cells after the line are after it
              </li>
            )}
          </ul>
        </>
      )}
    </div>
  )
}
