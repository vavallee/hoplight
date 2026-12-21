// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useQuery } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api } from '../../../../api/client'
import { qk } from '../../../../api/queryKeys'
import type { LinkSample, TraceRecord } from '../../../../api/types'
import { chart } from '../../../../components/chartTheme'
import { NodeName } from '../../../../components/NodeName'
import { Segmented } from '../../../../components/Field'
import { absoluteTime, relativeTime } from '../../../../lib/format'
import { MARGIN_WORD } from '../../../../lib/signal'
import { SERIES_COLORS } from '../../repeater/perf/PerfChart'
import { useBrush } from '../page/useBrush'
import { BAND_GLYPH, GaugeReadout, MarginGauge, signed } from './MarginGauge'
import { sampleMargin, tracesToPeer, type DirectRow } from './model'
import { SnrDistribution } from './SnrDistribution'

const dayTick = (span: number) => (ms: number) => {
  const t = new Date(ms)
  return span <= 2 * 86_400_000 ? t.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false }) : t.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

/** History of both directions: SNR in dB over time, with the decode limit as a dashed line. Dots are single readings. */
export function HistoryChart({ samples, limitDb, from, to, syncId, onBrush, labels }: { samples: LinkSample[]; limitDb: number | null; from: number; to: number; labels: SideLabels; syncId?: string; onBrush?: (from: number, to: number) => void }) {
  const brush = useBrush([from, to], onBrush)
  const data = samples.filter((s) => s.rx_snr !== undefined || s.tx_snr !== undefined).map((s) => ({ ts: s.ts, rx: s.rx_snr, tx: s.tx_snr }))
  if (data.length === 0) return <p className="text-xs text-zinc-400">No SNR readings in this range.</p>
  const tick = dayTick(to - from)
  return (
    <div className="h-52 w-full" role="img" aria-label={`SNR of both directions over time, ${data.length} readings${limitDb !== null ? `, decode limit ${limitDb.toFixed(1)} dB` : ''}. The table view lists every reading.`}>
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <LineChart data={data} syncId={syncId} syncMethod="value" margin={{ top: 8, right: 8, bottom: 0, left: -8 }} {...brush.handlers}>
          <CartesianGrid stroke={chart.grid} vertical={false} />
          <XAxis dataKey="ts" type="number" domain={[from, to]} scale="time" tickFormatter={tick} tick={chart.tick} stroke={chart.axis} tickCount={5} />
          <YAxis tick={chart.tick} stroke={chart.axis} unit=" dB" width={52} domain={['auto', 'auto']} />
          <Tooltip {...chart.tooltip} labelFormatter={(v) => absoluteTime(Number(v))} formatter={(v) => `${Number(v).toFixed(1)} dB`} />
          <Legend wrapperStyle={{ fontSize: 11 }} />
          {limitDb !== null && <ReferenceLine y={limitDb} stroke="#f87171" strokeDasharray="5 4" label={{ value: 'decode limit', fill: '#fca5a5', fontSize: 10, position: 'insideBottomRight' }} />}
          <Line type="linear" dataKey="rx" name={labels.rx} stroke={SERIES_COLORS[0]} strokeWidth={1.5} dot={{ r: 3 }} connectNulls isAnimationActive={false} />
          <Line type="linear" dataKey="tx" name={labels.tx} stroke={SERIES_COLORS[1]} strokeWidth={1.5} strokeDasharray="6 3" dot={{ r: 3, strokeWidth: 0 }} connectNulls isAnimationActive={false} />
          {brush.area}
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}

/** Every sample in range as a table. */
export function SamplesTable({ samples, radioSf, labels }: { samples: LinkSample[]; radioSf: number | null; labels: SideLabels }) {
  const rows = [...samples].sort((a, b) => b.ts - a.ts)
  if (rows.length === 0) return <p className="text-xs text-zinc-400">No samples in this range.</p>
  const cell = (snr: number | undefined, s: LinkSample) => {
    if (snr === undefined) return <span className="text-zinc-400">no reading</span>
    const m = sampleMargin(snr, s.sf, radioSf)
    return (
      <span className="font-mono tabular-nums">
        {signed(snr)} dB{m !== null && <span className="text-zinc-400"> ({signed(m)} over limit)</span>}
      </span>
    )
  }
  return (
    <div className="max-h-72 overflow-y-auto">
      <table className="w-full text-left text-xs">
        <caption className="sr-only">Link samples, newest first</caption>
        <thead className="sticky top-0 bg-zinc-900 text-[11px] text-zinc-300">
          <tr>
            <th scope="col" className="py-1 pr-2 font-medium">Time</th>
            <th scope="col" className="py-1 pr-2 font-medium">Source</th>
            <th scope="col" className="py-1 pr-2 font-medium">{labels.rx}</th>
            <th scope="col" className="py-1 font-medium">{labels.tx}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((s, i) => (
            <tr key={`${s.ts}-${s.source}-${i}`} className="border-t border-zinc-800 align-top">
              <td className="py-1 pr-2 text-zinc-300">{absoluteTime(s.ts)}</td>
              <td className="py-1 pr-2 text-zinc-300">
                {s.source === 'neighbours' ? 'neighbour table' : s.ok ? 'trace' : 'trace, no reply'}
                {s.sf ? `, SF${s.sf}` : ''}
              </td>
              <td className="py-1 pr-2">{cell(s.rx_snr, s)}</td>
              <td className="py-1">{cell(s.tx_snr, s)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Past traces to this neighbour, newest first, with outcome. */
export function TraceList({ traces, now }: { traces: TraceRecord[]; now: number }) {
  if (traces.length === 0) return <p className="text-xs text-zinc-400">No stored trace aimed at this neighbour.</p>
  return (
    <ul className="max-h-56 divide-y divide-zinc-800 overflow-y-auto text-xs">
      {traces.map((t) => (
        <li key={t.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-1.5">
          <span className={t.ok ? 'font-medium text-emerald-300' : 'font-medium text-red-300'}>
            <span aria-hidden="true">{t.ok ? '✓ ' : '✕ '}</span>
            {t.ok ? 'answered' : 'no reply'}
          </span>
          <span className="text-zinc-300" title={absoluteTime(t.ts)}>
            {relativeTime(t.ts, now)}
          </span>
          {t.snrs && t.snrs.length > 0 && <span className="font-mono text-zinc-300 tabular-nums">{t.snrs.map((v) => signed(v)).join(' / ')} dB</span>}
          {t.duration_ms !== null && <span className="text-zinc-400">{t.duration_ms} ms</span>}
          {t.error && <span className="text-red-300">{t.error}</span>}
          {t.run_id !== null && (
            <Link to={`/diagnostics/runs/${t.run_id}`} className="text-emerald-400 hover:underline">
              run {t.run_id}
            </Link>
          )}
        </li>
      ))}
    </ul>
  )
}

/** Who hears whom, by name: "<this repeater> hears <neighbour>" and the reverse. */
export interface SideLabels {
  rx: string
  tx: string
}

export const sideLabels = (self: string, name: string): SideLabels => ({ rx: `${self} hears ${name}`, tx: `${name} hears ${self}` })

export interface DrawerProps {
  row: DirectRow
  /** The name of this page's repeater. */
  self: string
  radioSf: number | null
  now: number
  from: number
  to: number
  onClose: () => void
  /** Action slot: the trace button of the lane, so the drawer and the row share one request. */
  actions: React.ReactNode
  /** Recharts sync id shared with the performance charts, so one crosshair crosses both. */
  syncId?: string
  /** A drag across the chart sets the page's time range. */
  onBrush?: (from: number, to: number) => void
}

/**
 * Detail of one neighbour: history of both directions with the decode limit,
 * distribution per direction, past traces, and the samples as a table. Closes
 * with Escape or the close button; focus moves to the close button on open.
 */
export function NeighbourDrawer({ row, self, radioSf, now, from, to, onClose, actions, syncId, onBrush }: DrawerProps) {
  const [view, setView] = useState<'chart' | 'table'>('chart')
  const labels = sideLabels(self, row.name)
  const closeRef = useRef<HTMLButtonElement>(null)
  // Closing returns focus to whatever opened the drawer (a row's Details button, a ring node, the palette).
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    return () => {
      if (opener && opener !== document.body && document.contains(opener)) opener.focus()
    }
  }, [])
  useEffect(() => {
    closeRef.current?.focus()
  }, [row.key])
  const traces = useQuery({ queryKey: qk.traces, queryFn: () => api.traces(300), staleTime: 30_000 })
  const past = useMemo(() => tracesToPeer(traces.data ?? [], row.key).filter((t) => t.ts >= from && t.ts <= to), [traces.data, row.key, from, to])
  const rxVals = row.samples.flatMap((s) => (s.rx_snr === undefined ? [] : [s.rx_snr]))
  const txVals = row.samples.flatMap((s) => (s.tx_snr === undefined ? [] : [s.tx_snr]))
  const limit = row.limitDb
  return (
    <aside
      role="dialog"
      aria-modal="false"
      aria-label={`Link to ${row.name}`}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose()
      }}
      className="space-y-4 rounded-lg border border-zinc-700 bg-zinc-900 p-4"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-semibold text-zinc-100">
            <NodeName id={row.key} />
          </h3>
          <p className="text-xs text-zinc-400">
            Direct link, one radio hop, {row.samples.length} readings in range · weakest side {row.weakest === null ? 'no reading' : `${signed(row.weakest)} dB, ${BAND_GLYPH[row.rx.margin === row.weakest ? row.rx.band : row.tx.band]} ${MARGIN_WORD[row.rx.margin === row.weakest ? row.rx.band : row.tx.band]}`}
          </p>
        </div>
        <button ref={closeRef} type="button" onClick={onClose} aria-label="Close neighbour detail" className="rounded p-1 text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100 focus-visible:outline-2 focus-visible:outline-emerald-500">
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <div className="space-y-1">
        <MarginGauge rx={row.rx} tx={row.tx} limitDb={limit} sf={row.rx.ts !== null && (row.tx.ts === null || row.rx.ts >= row.tx.ts) ? row.rx.sf : row.tx.sf} name={row.name} self={self} />
        <GaugeReadout rx={row.rx} tx={row.tx} now={now} self={self} name={row.name} />
      </div>
      <div className="flex flex-wrap items-center gap-2">{actions}</div>
      <section className="space-y-2" aria-label="History">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-medium text-zinc-200">History</h4>
          <Segmented label="History view" size="xs" value={view} onChange={setView} options={[{ value: 'chart', label: 'Chart' }, { value: 'table', label: 'Table' }]} />
        </div>
        {view === 'chart' ? <HistoryChart samples={row.samples} limitDb={limit} from={from} to={to} labels={labels} syncId={syncId} onBrush={onBrush} /> : <SamplesTable samples={row.samples} radioSf={radioSf} labels={labels} />}
      </section>
      <section className="space-y-2" aria-label="Distribution">
        <h4 className="text-xs font-medium text-zinc-200">Distribution of SNR</h4>
        <SnrDistribution series={[{ label: labels.rx, values: rxVals }, { label: labels.tx, values: txVals }]} limitDb={limit} />
      </section>
      <section className="space-y-2" aria-label="Past traces">
        <h4 className="text-xs font-medium text-zinc-200">Past traces to this neighbour</h4>
        {traces.isLoading ? <p className="text-xs text-zinc-400">Loading…</p> : <TraceList traces={past} now={now} />}
      </section>
    </aside>
  )
}

