// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import clsx from 'clsx'
import { Table2 } from 'lucide-react'
import { useState } from 'react'
import { CartesianGrid, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipContentProps } from 'recharts'
import type { Marker } from '../../../../api/types'
import { chart } from '../../../../components/chartTheme'
import { absoluteTime } from '../../../../lib/format'
import { markerLines } from '../../workbench/MarkerLines'
import type { Row } from '../historySeries'

/** Categorical series colours, in fixed order. Checked with the dataviz
 * palette validator against the zinc-950 surface: lightness band, chroma,
 * colour-blind separation (worst adjacent pair ΔE 17) and 3:1 contrast. A
 * chart never draws more than these five series. */
export const SERIES_COLORS = ['#10b981', '#0ea5e9', '#d97706', '#8b5cf6', '#f43f5e'] as const

export interface SeriesDef {
  key: string
  label: string
}

export interface PerfChartDef {
  id: string
  title: string
  hint: string
  unit: string
  digits: number
  series: SeriesDef[]
  min?: number
  max?: number
  /** Sparse measurements (traces, neighbour readings): draw each point. */
  sparse?: boolean
  /** Multiply values before display (0/1 reply flags shown as percent). */
  scale?: number
}

export function fmtValue(v: unknown, digits: number, unit: string): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—'
  const s = v.toFixed(digits)
  if (!unit) return s
  return unit === '%' || unit === '/h' ? `${s}${unit}` : `${s} ${unit}`
}

function tickFor(spanMs: number): (ms: number) => string {
  const d = 24 * 3_600_000
  if (spanMs <= 2 * d) return (ms) => new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false })
  if (spanMs <= 10 * d)
    return (ms) => {
      const t = new Date(ms)
      return `${t.toLocaleDateString(undefined, { weekday: 'short' })} ${String(t.getHours()).padStart(2, '0')}h`
    }
  return (ms) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

function latest(rows: Row[], key: string): number | null {
  for (let i = rows.length - 1; i >= 0; i--) {
    const v = rows[i][key]
    if (typeof v === 'number') return v
  }
  return null
}

/** Tooltip: the time, then every visible series at that time, value first. */
function Readout({ active, payload, label, def, colorOf }: TooltipContentProps<number, string> & { def: PerfChartDef; colorOf: (k: string) => string }) {
  if (!active || !payload?.length) return null
  return (
    <div className="rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs shadow-lg">
      <p className="mb-1 text-zinc-400">{absoluteTime(Number(label))}</p>
      <ul className="space-y-0.5">
        {def.series.map((s) => {
          const p = payload.find((x) => x.dataKey === s.key)
          if (!p) return null
          return (
            <li key={s.key} className="flex items-center gap-2">
              <span aria-hidden="true" className="inline-block h-0.5 w-3 rounded-full" style={{ background: colorOf(s.key) }} />
              <span className="font-mono font-semibold text-zinc-100 tabular-nums">{fmtValue(Number(p.value) * (def.scale ?? 1), def.digits, def.unit)}</span>
              <span className="text-zinc-400">{s.label}</span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

interface Props {
  def: PerfChartDef
  rows: Row[]
  domain: [number, number]
  reboots: number[]
  /** Operator markers, drawn as labelled vertical lines (see MarkerLegend). */
  markers?: Marker[]
  syncId: string
  onZoom: (from: number, to: number) => void
}

/**
 * One chart of the repeater page. Hover shows every series at that time and
 * moves a crosshair on the other charts; drag across the plot to zoom every
 * chart to that span; click a legend entry to hide or show its series.
 * Reboots are dashed vertical lines; markers are labelled lines. "Table" lists the plotted values.
 */
export function PerfChart({ def, rows, domain, reboots, markers, syncId, onZoom }: Props) {
  const [hidden, setHidden] = useState<Set<string>>(new Set())
  const [table, setTable] = useState(false)
  const [drag, setDrag] = useState<{ a: number; b: number } | null>(null)
  const present = def.series.filter((s) => rows.some((r) => typeof r[s.key] === 'number'))
  const colorOf = (k: string) => SERIES_COLORS[Math.max(0, def.series.findIndex((s) => s.key === k)) % SERIES_COLORS.length]
  const visible = present.filter((s) => !hidden.has(s.key))
  const scale = def.scale ?? 1
  const data = scale === 1 ? rows : rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, k === 'ts' || typeof v !== 'number' ? v : v * scale])) as Row)
  const toggle = (k: string) =>
    setHidden((h) => {
      const n = new Set(h)
      if (n.has(k)) n.delete(k)
      else n.add(k)
      return n
    })
  const tick = tickFor(domain[1] - domain[0])
  const head = present.length === 1 ? fmtValue((latest(rows, present[0].key) ?? NaN) * scale, def.digits, def.unit) : null
  const label = (v: unknown) => (typeof v === 'number' ? v : undefined)
  const finish = () => {
    if (drag && Math.abs(drag.b - drag.a) > (domain[1] - domain[0]) / 200) onZoom(Math.min(drag.a, drag.b), Math.max(drag.a, drag.b))
    setDrag(null)
  }

  return (
    <div className="flex min-w-0 flex-col rounded-md border border-zinc-800 bg-zinc-950/40 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 className="truncate text-xs font-medium text-zinc-200">{def.title}</h4>
          <p className="truncate text-[11px] text-zinc-500" title={def.hint}>
            {def.hint}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {head && <span className="font-mono text-xs text-zinc-300 tabular-nums">{head}</span>}
          <button
            type="button"
            onClick={() => setTable((t) => !t)}
            aria-pressed={table}
            title={table ? 'Show the chart' : 'Show the values as a table'}
            className={clsx('rounded p-1 hover:bg-zinc-800', table ? 'text-emerald-400' : 'text-zinc-500')}
          >
            <Table2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="sr-only">Table view of {def.title}</span>
          </button>
        </div>
      </div>
      {present.length > 1 && (
        <ul className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5 text-[11px]" aria-label={`${def.title} series`}>
          {present.map((s) => {
            const off = hidden.has(s.key)
            return (
              <li key={s.key}>
                <button
                  type="button"
                  onClick={() => toggle(s.key)}
                  aria-pressed={!off}
                  title={off ? `Show ${s.label}` : `Hide ${s.label}`}
                  className={clsx('flex items-center gap-1 rounded px-1 py-0.5 hover:bg-zinc-800', off ? 'text-zinc-600 line-through' : 'text-zinc-300')}
                >
                  <span aria-hidden="true" className="inline-block h-0.5 w-3 rounded-full" style={{ background: off ? '#3f3f46' : colorOf(s.key) }} />
                  <span className="max-w-40 truncate">{s.label}</span>
                  <span className="font-mono text-zinc-400 tabular-nums">{fmtValue((latest(rows, s.key) ?? NaN) * scale, def.digits, '')}</span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {present.length === 0 ? (
        <p className="mt-auto flex h-36 items-center justify-center text-xs text-zinc-500">No data in this range</p>
      ) : table ? (
        <div className="mt-2 max-h-36 overflow-auto rounded border border-zinc-800">
          <table className="w-full text-[11px]">
            <thead className="sticky top-0 bg-zinc-900 text-zinc-400">
              <tr>
                <th className="px-2 py-1 text-left font-medium">Time</th>
                {present.map((s) => (
                  <th key={s.key} className="px-2 py-1 text-right font-medium">
                    {s.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="font-mono text-zinc-300 tabular-nums">
              {[...rows]
                .reverse()
                .filter((r) => present.some((s) => typeof r[s.key] === 'number'))
                .slice(0, 500)
                .map((r) => (
                  <tr key={r.ts} className="border-t border-zinc-800/60">
                    <td className="px-2 py-0.5 whitespace-nowrap text-zinc-400">{absoluteTime(r.ts)}</td>
                    {present.map((s) => (
                      <td key={s.key} className="px-2 py-0.5 text-right">
                        {fmtValue(typeof r[s.key] === 'number' ? (r[s.key] as number) * scale : null, def.digits, '')}
                      </td>
                    ))}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="mt-auto h-36 cursor-crosshair select-none [&_.recharts-surface]:outline-none [&_.recharts-wrapper]:outline-none" role="img" aria-label={`${def.title} over time. Drag to zoom; use the table button for values.`}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={data}
              syncId={syncId}
              syncMethod="value"
              margin={{ top: 6, right: 6, bottom: 0, left: -4 }}
              onMouseDown={(s) => {
                const v = label(s.activeLabel)
                if (v !== undefined) setDrag({ a: v, b: v })
              }}
              onMouseMove={(s) => {
                const v = label(s.activeLabel)
                if (drag && v !== undefined) setDrag({ a: drag.a, b: v })
              }}
              onMouseUp={finish}
              onMouseLeave={() => setDrag(null)}
            >
              <CartesianGrid stroke={chart.grid} vertical={false} />
              <XAxis dataKey="ts" type="number" scale="time" domain={domain} allowDataOverflow tickFormatter={tick} tick={chart.tick} stroke={chart.axis} minTickGap={40} />
              <YAxis
                tick={chart.tick}
                stroke={chart.axis}
                width={44}
                domain={[def.min ?? 'auto', def.max ?? 'auto']}
                allowDecimals={def.digits > 0}
                tickFormatter={(v: number) => String(Number(v.toFixed(Math.min(def.digits, 2))))}
              />
              <Tooltip cursor={chart.tooltip.cursor} isAnimationActive={false} content={(p) => <Readout {...(p as TooltipContentProps<number, string>)} def={{ ...def, scale: 1 }} colorOf={colorOf} />} />
              {reboots
                .filter((t) => t >= domain[0] && t <= domain[1])
                .map((t) => (
                  <ReferenceLine key={t} x={t} stroke="#71717a" strokeDasharray="3 3" label={{ value: 'reboot', position: 'insideTopLeft', fill: '#a1a1aa', fontSize: 10 }} />
                ))}
              {markerLines(markers, domain)}
              {visible.map((s) => (
                <Line
                  key={s.key}
                  dataKey={s.key}
                  name={s.key}
                  stroke={colorOf(s.key)}
                  strokeWidth={def.sparse ? 1 : 2}
                  strokeOpacity={def.sparse ? 0.5 : 1}
                  dot={def.sparse || rows.length <= 40 ? { r: 4, strokeWidth: 2, stroke: '#09090b', fill: colorOf(s.key) } : false}
                  activeDot={{ r: 5, strokeWidth: 2, stroke: '#09090b' }}
                  connectNulls
                  isAnimationActive={false}
                />
              ))}
              {drag && drag.a !== drag.b && <ReferenceArea x1={drag.a} x2={drag.b} fill="#34d399" fillOpacity={0.12} stroke="#34d399" strokeOpacity={0.4} />}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  )
}
