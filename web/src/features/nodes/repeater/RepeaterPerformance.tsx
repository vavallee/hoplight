// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useQuery } from '@tanstack/react-query'
import clsx from 'clsx'
import { ArrowDownRight, ArrowUpRight, Minus, ZoomOut } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { api } from '../../../api/client'
import { useContactIndex } from '../../../api/hooks'
import { qk } from '../../../api/queryKeys'
import type { Contact, LPPValue, RepeaterStatus } from '../../../api/types'
import { Button } from '../../../components/Button'
import { Card } from '../../../components/Card'
import { ErrorBox } from '../../../components/ErrorBox'
import { Segmented } from '../../../components/Field'
import { absoluteTime, lppInUnits } from '../../../lib/format'
import { useUnits } from '../../../lib/units'
import { lppRows, statusRows, type Row } from './historySeries'
import { useMarkers } from '../workbench/markerHooks'
import { markersIn } from '../workbench/markers'
import { MarkerLegend } from '../workbench/MarkerLines'
import { NeighbourLinks } from './perf/NeighbourLinks'
import { fmtValue, PerfChart, SERIES_COLORS, type PerfChartDef } from './perf/PerfChart'
import { autoBucket, between, bucketRows, linkRows, medianOf, peersHeard, reboots, topPeers, traceReplyRate, type Agg } from './perf/series'

const H = 3_600_000

type Range = '6h' | '24h' | '168h' | '720h' | '2160h' | 'all'
const RANGES: { value: Range; label: string; hours: number }[] = [
  { value: '6h', label: '6 h', hours: 6 },
  { value: '24h', label: '24 h', hours: 24 },
  { value: '168h', label: '7 d', hours: 168 },
  { value: '720h', label: '30 d', hours: 720 },
  { value: '2160h', label: '90 d', hours: 2160 },
  { value: 'all', label: 'All', hours: 0 },
]

type Res = 'auto' | 'raw' | '1h' | '6h' | '1d'
const RES: { value: Res; label: string; ms: number; title: string }[] = [
  { value: 'auto', label: 'Auto', ms: -1, title: 'Group readings so the range stays readable' },
  { value: 'raw', label: 'Every reply', ms: 0, title: 'One point per status reply or measurement' },
  { value: '1h', label: 'Hourly', ms: H, title: 'One point per hour' },
  { value: '6h', label: '6-hourly', ms: 6 * H, title: 'One point per 6 hours' },
  { value: '1d', label: 'Daily', ms: 24 * H, title: 'One point per day' },
]

const LIMIT = 20000

// Gauges use the median of a bucket; everything else (rates) the mean.
const AGG: Record<string, Agg> = { noise: 'median', battery: 'median', rssi: 'median', snr: 'median', uptime_h: 'max', queue: 'max', err_events: 'max' }

const STATUS_SECTIONS: { title: string; blurb: string; charts: PerfChartDef[] }[] = [
  {
    title: 'Radio environment',
    blurb: 'Whether the repeater can hear: background noise and the share of packets it picked up but could not decode.',
    charts: [
      { id: 'noise', title: 'Noise floor', hint: 'Background RF level at the repeater; lower hears weaker signals', unit: 'dBm', digits: 0, series: [{ key: 'noise', label: 'noise floor' }] },
      {
        id: 'err_pct',
        title: 'Receive error share',
        hint: 'Undecodable share of all packets picked up: weak, colliding or interference',
        unit: '%',
        digits: 0,
        min: 0,
        max: 100,
        series: [{ key: 'err_pct', label: 'error share' }],
      },
      { id: 'rssi', title: 'Last packet signal strength', hint: 'RSSI of the last packet received; often your own request', unit: 'dBm', digits: 0, series: [{ key: 'rssi', label: 'RSSI' }] },
      { id: 'snr', title: 'Last packet SNR', hint: 'SNR of the last packet received; often your own request', unit: 'dB', digits: 1, series: [{ key: 'snr', label: 'SNR' }] },
    ],
  },
  {
    title: 'Traffic and airtime',
    blurb: 'How much the repeater hears and relays for the mesh, and how much of the channel it uses.',
    charts: [
      {
        id: 'packets',
        title: 'Packets per hour',
        hint: 'Flood is mesh-wide traffic; direct is routed to or through this repeater',
        unit: '/h',
        digits: 1,
        min: 0,
        series: [
          { key: 'recv_flood', label: 'received flood' },
          { key: 'recv_direct', label: 'received direct' },
          { key: 'sent_flood', label: 'sent flood' },
          { key: 'sent_direct', label: 'sent direct' },
        ],
      },
      {
        id: 'errs',
        title: 'Errors and duplicates per hour',
        hint: 'Errors: picked up but undecodable. Duplicates: copies already relayed',
        unit: '/h',
        digits: 1,
        min: 0,
        series: [
          { key: 'recv_errors', label: 'receive errors' },
          { key: 'flood_dups', label: 'flood duplicates' },
          { key: 'direct_dups', label: 'direct duplicates' },
        ],
      },
      {
        id: 'air',
        title: 'Airtime',
        hint: 'Share of time transmitting and receiving; regional duty-cycle limits apply to transmit',
        unit: '%',
        digits: 2,
        min: 0,
        series: [
          { key: 'tx_pct', label: 'transmit' },
          { key: 'rx_pct', label: 'receive' },
        ],
      },
    ],
  },
  {
    title: 'Power and uptime',
    blurb: 'Whether the repeater stays up: supply voltage, reboots and its transmit backlog.',
    charts: [
      { id: 'battery', title: 'Battery', hint: 'Voltage the repeater reports', unit: 'V', digits: 2, series: [{ key: 'battery', label: 'battery' }] },
      { id: 'uptime', title: 'Uptime', hint: 'Hours since boot; a drop is a reboot or power loss', unit: 'h', digits: 1, min: 0, series: [{ key: 'uptime_h', label: 'uptime' }] },
      {
        id: 'queue',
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
    ],
  },
]

type Better = 'up' | 'down' | null

interface TileDef {
  label: string
  value: number | null
  prev: number | null
  unit: string
  digits: number
  better: Better
  /** Smallest change worth calling better or worse. */
  threshold: number
  hint: string
}

function Tile({ t, prevLabel }: { t: TileDef; prevLabel: string | null }) {
  const d = t.value !== null && t.prev !== null ? t.value - t.prev : null
  const significant = d !== null && Math.abs(d) >= t.threshold
  const good = significant && t.better !== null && (d > 0) === (t.better === 'up')
  const bad = significant && t.better !== null && !good
  const Icon = d === null || !significant ? Minus : d > 0 ? ArrowUpRight : ArrowDownRight
  return (
    <div className="rounded-md border border-zinc-800 bg-zinc-950/40 px-3 py-2" title={t.hint}>
      <p className="truncate text-[11px] text-zinc-400">{t.label}</p>
      <p className="font-mono text-lg font-semibold text-zinc-100 tabular-nums">{fmtValue(t.value, t.digits, t.unit)}</p>
      {prevLabel && (
        <p className="flex items-center gap-1 text-[11px] text-zinc-400">
          <Icon className={clsx('h-3.5 w-3.5 shrink-0', good ? 'text-emerald-400' : bad ? 'text-red-400' : 'text-zinc-500')} aria-hidden="true" />
          <span className="truncate">
            {d === null ? `no data ${prevLabel}` : `${d > 0 ? '+' : ''}${fmtValue(d, t.digits, t.unit)} vs ${fmtValue(t.prev, t.digits, t.unit)} ${prevLabel}`}
          </span>
          {good && <span className="shrink-0 font-medium text-emerald-400">better</span>}
          {bad && <span className="shrink-0 font-medium text-red-400">worse</span>}
        </p>
      )}
    </div>
  )
}

function Section({ title, blurb, children }: { title: string; blurb: string; children: ReactNode }) {
  return (
    <section className="space-y-2" aria-label={title}>
      <div>
        <h3 className="text-sm font-medium text-zinc-200">{title}</h3>
        <p className="text-xs text-zinc-500">{blurb}</p>
      </div>
      <div className="grid gap-3 md:grid-cols-2 2xl:grid-cols-3">{children}</div>
    </section>
  )
}

function mean(rows: Row[], key: string): number | null {
  const xs = rows.map((r) => r[key]).filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null
}

/**
 * The repeater's performance over time: headline figures against the
 * previous period, then charts of its links, radio environment, traffic and
 * power. One range, resolution and zoom apply to every figure and chart.
 */
export function RepeaterPerformance({ contact }: { contact: Contact }) {
  const key = contact.public_key
  const idx = useContactIndex()
  const [range, setRange] = useState<Range>('168h')
  const [res, setRes] = useState<Res>('auto')
  const [zoom, setZoom] = useState<[number, number] | null>(null)
  const hours = RANGES.find((r) => r.value === range)?.hours ?? 168
  // Fetch twice the range so the figures can be compared with the period before.
  const since = hours ? `${hours * 2}h` : '87600h'
  const status = useQuery({
    queryKey: [...qk.contactHistory(key, 'status'), since, LIMIT],
    queryFn: () => api.contactHistory<RepeaterStatus>(key, 'status', since, LIMIT),
    refetchInterval: 5 * 60_000,
  })
  const lpp = useQuery({
    queryKey: [...qk.contactHistory(key, 'lpp'), since, LIMIT],
    queryFn: () => api.contactHistory<LPPValue[]>(key, 'lpp', since, LIMIT),
    refetchInterval: 5 * 60_000,
  })
  const markersQ = useMarkers(key)
  const links = useQuery({ queryKey: qk.contactLinks(key, since), queryFn: () => api.contactLinks(key, since), refetchInterval: 5 * 60_000 })

  const allRows = useMemo(() => statusRows(status.data ?? []), [status.data])
  const [units] = useUnits()
  const sensors = useMemo(() => lppRows((lpp.data ?? []).map((p) => ({ ...p, data: Array.isArray(p.data) ? p.data.map((v) => lppInUnits(v, units)) : p.data }))), [lpp.data, units])
  const allLinks = useMemo(() => links.data ?? [], [links.data])
  const allLinkRows = useMemo(() => linkRows(allLinks), [allLinks])
  const boots = useMemo(() => reboots(allRows), [allRows])
  const peers = useMemo(() => topPeers(allLinks, SERIES_COLORS.length), [allLinks])

  const now = status.dataUpdatedAt || Date.now()
  const firstTs = Math.min(allRows[0]?.ts ?? now, allLinkRows[0]?.ts ?? now, sensors.rows[0]?.ts ?? now)
  const window: [number, number] = hours ? [now - hours * H, now] : [firstTs, now]
  const domain: [number, number] = zoom ?? window
  const span = domain[1] - domain[0]
  const prev: [number, number] | null = hours || zoom ? [domain[0] - span, domain[0]] : null
  const resMs = RES.find((r) => r.value === res)?.ms ?? -1
  const bucket = resMs < 0 ? autoBucket(span) : resMs

  const view = (rows: Row[], aggs: Record<string, Agg>, def: Agg = 'mean', minBucket = 0) =>
    bucketRows(between(rows, domain[0], domain[1] + 1), Math.max(bucket, minBucket), aggs, def)
  const rows = view(allRows, AGG)
  const sensorRows = view(sensors.rows, {}, 'median')
  const lRows = view(allLinkRows, {}, 'median')

  const peerLabel = (p: string) => {
    const c = idx.resolve(p)
    return c?.name ? `${c.name} (${p.slice(0, 2)})` : p
  }
  const peerSeries = (prefix: string) => peers.map((p) => ({ key: `${prefix}:${p.peer}`, label: peerLabel(p.peer) }))

  const linkCharts: PerfChartDef[] = [
    {
      id: 'rx',
      title: 'Repeater hears its neighbours',
      hint: 'SNR at the repeater, from traces through it and its neighbour table',
      unit: 'dB',
      digits: 1,
      sparse: true,
      series: peerSeries('rx'),
    },
    { id: 'tx', title: 'Neighbours hear the repeater', hint: 'SNR at each neighbour, from traces through the repeater', unit: 'dB', digits: 1, sparse: true, series: peerSeries('tx') },
    {
      id: 'me',
      title: 'Link to my radio',
      hint: 'Traces from my radio to the repeater and back',
      unit: 'dB',
      digits: 1,
      sparse: true,
      series: [
        { key: 'rx:me', label: 'repeater hears me' },
        { key: 'tx:me', label: 'I hear the repeater' },
      ],
    },
  ]

  // Headline figures, current span against the span before it.
  const cur = between(allRows, domain[0], domain[1] + 1)
  const old = prev ? between(allRows, prev[0], prev[1]) : []
  const linkRx = (from: number, to: number) => medianOf(between(allLinkRows, from, to).map((r) => ({ ts: r.ts, v: Object.entries(r).find(([k]) => k.startsWith('rx:') && k !== 'rx:me')?.[1] ?? null })), 'v')
  const bootsIn = (from: number, to: number) => boots.filter((t) => t >= from && t < to).length
  const tiles: TileDef[] = [
    { label: 'Noise floor', value: medianOf(cur, 'noise'), prev: prev ? medianOf(old, 'noise') : null, unit: 'dBm', digits: 0, better: 'down', threshold: 2, hint: 'Median background level at the repeater' },
    { label: 'Flood packets heard', value: mean(cur, 'recv_flood'), prev: prev ? mean(old, 'recv_flood') : null, unit: '/h', digits: 1, better: 'up', threshold: 3, hint: 'Mesh-wide traffic the repeater received, per hour. Swings with how busy the mesh is' },
    { label: 'Receive error share', value: mean(cur, 'err_pct'), prev: prev ? mean(old, 'err_pct') : null, unit: '%', digits: 0, better: 'down', threshold: 5, hint: 'Share of packets picked up that could not be decoded' },
    {
      label: 'Neighbour SNR at repeater',
      value: linkRx(domain[0], domain[1] + 1),
      prev: prev ? linkRx(prev[0], prev[1]) : null,
      unit: 'dB',
      digits: 1,
      better: 'up',
      threshold: 2,
      hint: 'Median SNR at which the repeater heard any neighbour, from traces and its neighbour table',
    },
    {
      label: 'Neighbours heard',
      value: peersHeard(allLinks, domain[0], domain[1] + 1),
      prev: prev ? peersHeard(allLinks, prev[0], prev[1]) : null,
      unit: '',
      digits: 0,
      better: null,
      threshold: 1,
      hint: 'Distinct neighbours with a trace reply or a neighbour-table reading',
    },
    {
      label: 'Trace replies',
      value: ((v) => (v === null ? null : v * 100))(traceReplyRate(allLinks, domain[0], domain[1] + 1)),
      prev: prev ? ((v) => (v === null ? null : v * 100))(traceReplyRate(allLinks, prev[0], prev[1])) : null,
      unit: '%',
      digits: 0,
      better: 'up',
      threshold: 15,
      hint: 'Share of traces through the repeater to a neighbour that came back',
    },
    { label: 'Transmit airtime', value: mean(cur, 'tx_pct'), prev: prev ? mean(old, 'tx_pct') : null, unit: '%', digits: 2, better: null, threshold: 0.5, hint: 'Share of time the repeater spent transmitting' },
    {
      label: 'Reboots',
      value: bootsIn(domain[0], domain[1] + 1),
      prev: prev ? bootsIn(prev[0], prev[1]) : null,
      unit: '',
      digits: 0,
      better: 'down',
      threshold: 1,
      hint: 'Uptime drops between two status replies',
    },
  ]
  const prevLabel = prev ? `the ${zoom ? 'span' : RANGES.find((r) => r.value === range)?.label} before` : null

  const sensorCharts: PerfChartDef[] = sensors.sensors
    .filter((s) => !(allRows.some((r) => typeof r.battery === 'number') && s.label === 'voltage' && s.unit === 'V'))
    .map((s) => ({ id: s.id, title: s.label.charAt(0).toUpperCase() + s.label.slice(1), hint: 'Telemetry sensor reading', unit: s.unit, digits: s.unit === 'V' ? 2 : 1, series: [{ key: s.id, label: s.label }] }))
  const loading = status.isLoading || links.isLoading
  const markers = markersQ.data
  const chartProps = { domain, reboots: boots, markers, syncId: `rep-${key}`, onZoom: (a: number, b: number) => setZoom([a, b]) }
  const bucketLabel = bucket === 0 ? 'one point per reply' : bucket === H ? 'hourly points' : bucket < 24 * H ? `${bucket / H}-hourly points` : 'daily points'

  return (
    <Card
      title="Performance"
      subtitle={`${absoluteTime(domain[0])} to ${absoluteTime(domain[1])} · ${bucketLabel} · drag across a chart to zoom`}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {zoom && (
            <Button size="sm" icon={<ZoomOut className="h-3.5 w-3.5" />} onClick={() => setZoom(null)}>
              Reset zoom
            </Button>
          )}
          <Segmented
            label="Range"
            size="xs"
            value={range}
            onChange={(v) => {
              setRange(v)
              setZoom(null)
            }}
            options={RANGES.map(({ value, label }) => ({ value, label }))}
          />
          <Segmented label="Resolution" size="xs" value={res} onChange={setRes} options={RES.map(({ value, label, title }) => ({ value, label, title }))} />
        </div>
      }
    >
      <div className={clsx('space-y-5 transition-opacity', (status.isFetching || links.isFetching) && !loading && 'opacity-70')}>
        <ErrorBox error={status.error} title="Could not load status history" />
        <ErrorBox error={links.error} title="Could not load link history" />
        <ErrorBox error={lpp.error} title="Could not load telemetry history" />
        {loading ? (
          <p className="text-xs text-zinc-500">Loading history…</p>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
              {tiles.map((t) => (
                <Tile key={t.label} t={t} prevLabel={prevLabel} />
              ))}
            </div>
            {markersIn(markers ?? [], domain).length > 0 && <MarkerLegend markers={markers ?? []} domain={domain} />}
            <Section title="Links and reach" blurb="Which neighbours the repeater reaches and how strongly, in both directions. The five neighbours with the most measurements are shown; run link tests to add more.">
              <NeighbourLinks links={allLinks} span={domain} prev={prev} prevLabel={prevLabel} />
              {linkCharts.map((d) => (
                <PerfChart key={d.id} def={d} rows={lRows} {...chartProps} />
              ))}
            </Section>
            {STATUS_SECTIONS.map((s) => (
              <Section key={s.title} title={s.title} blurb={s.blurb}>
                {s.charts.map((d) => (
                  <PerfChart key={d.id} def={d} rows={rows} {...chartProps} />
                ))}
                {s.title === 'Power and uptime' && sensorCharts.map((d) => <PerfChart key={d.id} def={d} rows={sensorRows} {...chartProps} />)}
              </Section>
            ))}
            <p className="text-[11px] text-zinc-500">
              Status figures come from status replies (a request on this page, or HOPLIGHT_REPEATER_POLL for favourites). Counters become rates between two replies; an interval with a reboot has no rate.
            </p>
          </>
        )}
      </div>
    </Card>
  )
}
