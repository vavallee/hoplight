// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api } from '../../../api/client'
import { qk } from '../../../api/queryKeys'
import type { Contact, LPPValue, RepeaterStatus } from '../../../api/types'
import { Card } from '../../../components/Card'
import { chart } from '../../../components/chartTheme'
import { ErrorBox } from '../../../components/ErrorBox'
import { Segmented } from '../../../components/Field'
import { absoluteTime } from '../../../lib/format'
import { lppRows, statusRows, type Row } from './historySeries'

type Range = '24h' | '168h' | '720h'

const RANGES: { value: Range; label: string }[] = [
  { value: '24h', label: '24 h' },
  { value: '168h', label: '7 days' },
  { value: '720h', label: '30 days' },
]

// 30 days of 15-minute polls is 2,880 replies; the API caps a request at 5,000.
const LIMIT = 5000

const PALETTE = [chart.accent, chart.secondary, '#fbbf24' /* amber-400 */, '#a78bfa' /* violet-400 */]

interface Series {
  key: string
  label: string
}

interface ChartDef {
  title: string
  hint: string
  unit: string
  digits: number
  series: Series[]
  min?: number
}

const STATUS_CHARTS: ChartDef[] = [
  { title: 'Noise floor', hint: 'Background RF level at the repeater', unit: 'dBm', digits: 0, series: [{ key: 'noise', label: 'noise floor' }] },
  { title: 'Battery', hint: 'Voltage the repeater reports', unit: 'V', digits: 2, series: [{ key: 'battery', label: 'battery' }] },
  {
    title: 'Airtime',
    hint: 'Share of time spent transmitting and receiving between two replies',
    unit: '%',
    digits: 2,
    min: 0,
    series: [
      { key: 'tx_pct', label: 'transmit' },
      { key: 'rx_pct', label: 'receive' },
    ],
  },
  {
    title: 'Packets per hour',
    hint: 'Received and sent, by routing, between two replies',
    unit: '/h',
    digits: 1,
    min: 0,
    series: [
      { key: 'recv_flood', label: 'recv flood' },
      { key: 'recv_direct', label: 'recv direct' },
      { key: 'sent_flood', label: 'sent flood' },
      { key: 'sent_direct', label: 'sent direct' },
    ],
  },
  {
    title: 'Receive errors and duplicates per hour',
    hint: 'Errors: heard but not decodable (weak or collided). Duplicates: copies already seen',
    unit: '/h',
    digits: 1,
    min: 0,
    series: [
      { key: 'recv_errors', label: 'receive errors' },
      { key: 'flood_dups', label: 'flood dups' },
      { key: 'direct_dups', label: 'direct dups' },
    ],
  },
  {
    title: 'Last packet heard',
    hint: 'Signal of the last packet the repeater received; often your own request',
    unit: '',
    digits: 1,
    series: [
      { key: 'rssi', label: 'RSSI (dBm)' },
      { key: 'snr', label: 'SNR (dB)' },
    ],
  },
  { title: 'Uptime', hint: 'Hours since boot; a drop to zero is a reboot or power loss', unit: 'h', digits: 1, min: 0, series: [{ key: 'uptime_h', label: 'uptime' }] },
  {
    title: 'Transmit queue and error events',
    hint: 'Packets waiting to send, and the radio error counter',
    unit: '',
    digits: 0,
    min: 0,
    series: [
      { key: 'queue', label: 'TX queue' },
      { key: 'err_events', label: 'error events' },
    ],
  },
]

function tickFormatter(range: Range): (ms: number) => string {
  if (range === '24h') return (ms) => new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false })
  if (range === '168h')
    return (ms) => {
      const d = new Date(ms)
      return `${d.toLocaleDateString(undefined, { weekday: 'short' })} ${String(d.getHours()).padStart(2, '0')}:00`
    }
  return (ms) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

function fmt(v: unknown, digits: number, unit: string): string {
  if (typeof v !== 'number') return '—'
  return `${v.toFixed(digits)}${unit ? (unit === '%' || unit === '/h' ? unit : ` ${unit}`) : ''}`
}

function latest(rows: Row[], key: string): number | null {
  for (let i = rows.length - 1; i >= 0; i--) {
    const v = rows[i][key]
    if (typeof v === 'number') return v
  }
  return null
}

function MiniChart({ def, rows, range, domain }: { def: ChartDef; rows: Row[]; range: Range; domain: [number, number] }) {
  const has = def.series.filter((s) => rows.some((r) => typeof r[s.key] === 'number'))
  const tick = tickFormatter(range)
  const head = has.length === 1 ? fmt(latest(rows, has[0].key), def.digits, def.unit) : null
  return (
    <div className="flex min-w-0 flex-col rounded-md border border-zinc-800 bg-zinc-950/40 p-3">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="truncate text-xs font-medium text-zinc-200">{def.title}</h3>
        {head && <span className="shrink-0 font-mono text-xs text-zinc-300 tabular-nums">{head}</span>}
      </div>
      <p className="mb-1 truncate text-[11px] text-zinc-500" title={def.hint}>
        {def.hint}
      </p>
      {has.length > 1 && (
        <ul className="mb-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-zinc-400">
          {has.map((s) => (
            <li key={s.key} className="flex items-center gap-1">
              <span className="inline-block h-2 w-2 rounded-full" style={{ background: PALETTE[def.series.indexOf(s) % PALETTE.length] }} />
              {s.label} <span className="font-mono text-zinc-300 tabular-nums">{fmt(latest(rows, s.key), def.digits, '')}</span>
            </li>
          ))}
        </ul>
      )}
      {has.length === 0 ? (
        <p className="mt-auto flex h-32 items-center justify-center text-xs text-zinc-500">No data in this range</p>
      ) : (
        <div className="mt-auto h-32" role="img" aria-label={`${def.title} history`}>
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={rows} margin={{ top: 4, right: 4, bottom: 0, left: -4 }}>
              <CartesianGrid stroke={chart.grid} vertical={false} />
              <XAxis dataKey="ts" type="number" scale="time" domain={domain} tickFormatter={tick} tick={chart.tick} stroke={chart.axis} minTickGap={36} />
              <YAxis
                tick={chart.tick}
                stroke={chart.axis}
                width={44}
                domain={[def.min ?? 'auto', 'auto']}
                allowDecimals={def.digits > 0}
                tickFormatter={(v: number) => String(Number(v.toFixed(Math.min(def.digits, 2))))}
              />
              <Tooltip
                {...chart.tooltip}
                labelFormatter={(v) => absoluteTime(Number(v))}
                formatter={(v, name) => [fmt(v, def.digits, def.unit), def.series.find((s) => s.key === name)?.label ?? String(name)]}
              />
              {has.map((s) => (
                <Line
                  key={s.key}
                  dataKey={s.key}
                  stroke={PALETTE[def.series.indexOf(s) % PALETTE.length]}
                  strokeWidth={1.5}
                  dot={rows.length <= 60 ? { r: 1.5 } : false}
                  connectNulls
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  )
}

/** Every figure the repeater reports, charted over time, all at once. */
export function RepeaterHistory({ contact }: { contact: Contact }) {
  const key = contact.public_key
  const [range, setRange] = useState<Range>('168h')
  // The extra key element keeps these apart from the status card's own query while
  // still matching its invalidation of qk.contactHistory(key, 'status').
  const status = useQuery({
    queryKey: [...qk.contactHistory(key, 'status'), range],
    queryFn: () => api.contactHistory<RepeaterStatus>(key, 'status', range, LIMIT),
  })
  const lpp = useQuery({
    queryKey: [...qk.contactHistory(key, 'lpp'), range],
    queryFn: () => api.contactHistory<LPPValue[]>(key, 'lpp', range, LIMIT),
  })
  const rows = useMemo(() => statusRows(status.data ?? []), [status.data])
  const sensors = useMemo(() => lppRows(lpp.data ?? []), [lpp.data])
  // The telemetry battery voltage repeats the status battery chart; leave it out when that has data.
  const hasBattery = rows.some((r) => typeof r.battery === 'number')
  const sensorCharts: ChartDef[] = sensors.sensors
    .filter((s) => !(hasBattery && s.label === 'voltage' && s.unit === 'V'))
    .map((s) => ({
    title: s.label.charAt(0).toUpperCase() + s.label.slice(1),
    hint: 'Telemetry sensor reading',
    unit: s.unit,
    digits: s.unit === 'V' ? 2 : 1,
    series: [{ key: s.id, label: s.label }],
  }))
  const [now] = useState(() => Date.now())
  const span = { '24h': 24, '168h': 168, '720h': 720 }[range] * 3_600_000
  const domain: [number, number] = [now - span, Math.max(now, rows.at(-1)?.ts ?? 0, sensors.rows.at(-1)?.ts ?? 0)]
  return (
    <Card
      title="Repeater history"
      subtitle={`${rows.length} status replies, ${sensors.rows.length} telemetry replies. Each status request or poll (HOPLIGHT_REPEATER_POLL) adds one.`}
      actions={<Segmented label="History range" size="xs" value={range} onChange={setRange} options={RANGES} />}
    >
      <ErrorBox error={status.error} title="Could not load status history" />
      <ErrorBox error={lpp.error} title="Could not load telemetry history" />
      {status.isLoading ? (
        <p className="text-xs text-zinc-500">Loading history…</p>
      ) : rows.length === 0 && sensors.rows.length === 0 ? (
        <p className="text-sm text-zinc-400">No status recorded in this range. Request status, or set HOPLIGHT_REPEATER_POLL to poll favourite repeaters.</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
          {STATUS_CHARTS.map((d) => (
            <MiniChart key={d.title} def={d} rows={rows} range={range} domain={domain} />
          ))}
          {sensorCharts.map((d) => (
            <MiniChart key={d.series[0].key} def={d} rows={sensors.rows} range={range} domain={domain} />
          ))}
        </div>
      )}
    </Card>
  )
}
