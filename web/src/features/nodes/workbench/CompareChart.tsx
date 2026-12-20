// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { Table2 } from 'lucide-react'
import { useState } from 'react'
import { CartesianGrid, Line, LineChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis, type TooltipContentProps } from 'recharts'
import type { Marker } from '../../../api/types'
import { chart } from '../../../components/chartTheme'
import clsx from 'clsx'
import { fmtValue } from '../repeater/perf/PerfChart'
import type { Difference, Win } from './compare'
import { markerAt, markerTag, KIND_STYLE } from './markers'
import { shadeBetween, type OverlayRow } from './overlay'
import { VerdictBadge } from './VerdictBadge'

const H = 3_600_000
/** Window A is blue and solid, window B amber and dashed: told apart by pattern and by the legend words. */
export const WIN_STYLE = { a: { color: '#38bdf8', dash: undefined as string | undefined, word: 'A (before)' }, b: { color: '#fbbf24', dash: '6 3', word: 'B (after)' } }

function Readout({ active, payload, label, digits, unit }: TooltipContentProps<number, string> & { digits: number; unit: string }) {
  if (!active || !payload?.length) return null
  const get = (k: string) => payload.find((p) => p.dataKey === k)?.value
  return (
    <div className="rounded-md border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs shadow-lg">
      <p className="mb-1 text-zinc-400">{Number(label).toFixed(1)} h into the window</p>
      <p className="text-zinc-100">
        <span className="text-sky-300">A</span> <span className="font-mono tabular-nums">{fmtValue(get('a'), digits, unit)}</span>
      </p>
      <p className="text-zinc-100">
        <span className="text-amber-300">B</span> <span className="font-mono tabular-nums">{fmtValue(get('b'), digits, unit)}</span>
      </p>
    </div>
  )
}

export interface CompareChartProps {
  title: string
  hint?: string
  unit: string
  digits: number
  rows: OverlayRow[]
  winA: Win
  winB: Win
  diff: Difference
  /** Sentence stating the difference (describeDifference). */
  statement: string
  words?: { up: string; down: string }
  markers?: Marker[]
}

/**
 * Window A and window B of one figure on one axis (hours since each window
 * started), the median of each as a dashed line and the band between the
 * medians shaded. Markers that fall inside a window are drawn at their place
 * in it.
 */
export function CompareChart({ title, hint, unit, digits, rows, winA, winB, diff, statement, words, markers }: CompareChartProps) {
  const [table, setTable] = useState(false)
  const band = shadeBetween(diff.medA, diff.medB)
  const span = Math.max(winA.to - winA.from, winB.to - winB.from) / H
  const inside = (m: Marker, w: Win) => markerAt(m) >= w.from && markerAt(m) <= w.to
  const lines = (markers ?? []).flatMap((m) =>
    ([['A', winA], ['B', winB]] as const)
      .filter(([, w]) => inside(m, w))
      .map(([n, w]) => ({ key: `${m.id}-${n}`, x: (markerAt(m) - w.from) / H, text: `${markerTag(m)} in ${n}`, dash: KIND_STYLE[m.kind].dash })),
  )
  const empty = rows.length === 0
  return (
    <div className="flex min-w-0 flex-col rounded-md border border-zinc-800 bg-zinc-950/40 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 className="text-xs font-medium text-zinc-200">{title}</h4>
          {hint && <p className="text-[11px] text-zinc-400">{hint}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <VerdictBadge verdict={diff.verdict} up={words?.up} down={words?.down} />
          <button
            type="button"
            onClick={() => setTable((t) => !t)}
            aria-pressed={table}
            title={table ? 'Show the chart' : 'Show the values as a table'}
            className={clsx('rounded p-1 hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-emerald-500', table ? 'text-emerald-400' : 'text-zinc-400')}
          >
            <Table2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="sr-only">Table view of {title}</span>
          </button>
        </div>
      </div>
      <ul className="mt-1 flex flex-wrap gap-x-3 text-[11px] text-zinc-300" aria-label={`${title} windows`}>
        {(['a', 'b'] as const).map((k) => (
          <li key={k} className="flex items-center gap-1.5">
            <svg width="22" height="8" aria-hidden="true">
              <line x1="1" y1="4" x2="21" y2="4" stroke={WIN_STYLE[k].color} strokeWidth="2" strokeDasharray={WIN_STYLE[k].dash} />
            </svg>
            <span>{WIN_STYLE[k].word}</span>
            <span className="font-mono text-zinc-400 tabular-nums">median {fmtValue(k === 'a' ? diff.medA : diff.medB, digits, unit)}</span>
          </li>
        ))}
      </ul>
      {empty ? (
        <p className="flex h-40 items-center justify-center text-xs text-zinc-400">No readings in either window</p>
      ) : table ? (
        <div className="mt-2 max-h-40 overflow-auto rounded border border-zinc-800">
          <table className="w-full text-[11px]">
            <thead className="sticky top-0 bg-zinc-900 text-zinc-400">
              <tr>
                <th className="px-2 py-1 text-left font-medium">Hours into window</th>
                <th className="px-2 py-1 text-right font-medium">A</th>
                <th className="px-2 py-1 text-right font-medium">B</th>
              </tr>
            </thead>
            <tbody className="font-mono text-zinc-300 tabular-nums">
              {rows.map((r) => (
                <tr key={r.t} className="border-t border-zinc-800/60">
                  <td className="px-2 py-0.5 text-zinc-400">{r.t.toFixed(1)}</td>
                  <td className="px-2 py-0.5 text-right">{fmtValue(r.a, digits, '')}</td>
                  <td className="px-2 py-0.5 text-right">{fmtValue(r.b, digits, '')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="mt-1 h-40 select-none [&_.recharts-surface]:outline-none [&_.recharts-wrapper]:outline-none" role="img" aria-label={`${title}: windows A and B overlaid. ${statement}`}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: -4 }}>
              <CartesianGrid stroke={chart.grid} vertical={false} />
              <XAxis dataKey="t" type="number" domain={[0, span]} allowDataOverflow tick={chart.tick} stroke={chart.axis} minTickGap={32} tickFormatter={(v: number) => (span > 48 ? `${Math.round(v / 24)} d` : `${Math.round(v)} h`)} />
              <YAxis tick={chart.tick} stroke={chart.axis} width={44} domain={['auto', 'auto']} tickFormatter={(v: number) => String(Number(v.toFixed(Math.min(digits, 1))))} />
              <Tooltip cursor={chart.tooltip.cursor} isAnimationActive={false} content={(p) => <Readout {...(p as TooltipContentProps<number, string>)} digits={digits} unit={unit} />} />
              {band && <ReferenceArea y1={band.y1} y2={band.y2} fill="#a1a1aa" fillOpacity={0.2} stroke="none" ifOverflow="extendDomain" />}
              {diff.medA !== null && <ReferenceLine y={diff.medA} stroke={WIN_STYLE.a.color} strokeDasharray="2 3" strokeOpacity={0.8} ifOverflow="extendDomain" />}
              {diff.medB !== null && <ReferenceLine y={diff.medB} stroke={WIN_STYLE.b.color} strokeDasharray="2 3" strokeOpacity={0.8} ifOverflow="extendDomain" />}
              {lines.map((l) => (
                <ReferenceLine key={l.key} x={l.x} stroke="#e4e4e7" strokeWidth={1.25} strokeDasharray={l.dash === 'none' ? undefined : l.dash} label={{ value: l.text, position: 'insideTopRight', fill: '#e4e4e7', fontSize: 10 }} />
              ))}
              <Line dataKey="a" name="A" stroke={WIN_STYLE.a.color} strokeWidth={2} dot={false} connectNulls isAnimationActive={false} />
              <Line dataKey="b" name="B" stroke={WIN_STYLE.b.color} strokeWidth={2} strokeDasharray={WIN_STYLE.b.dash} dot={false} connectNulls isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
      <p className="mt-2 text-xs text-zinc-300">{statement}</p>
    </div>
  )
}
