// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { Link } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api } from '../../api/client'
import { useAllContacts, useRadio } from '../../api/hooks'
import { qk } from '../../api/queryKeys'
import type { Contact, DiagRun, NodeTypeName, RadioSample } from '../../api/types'
import type { LiveAdvert } from '../../api/wsCache'
import { Badge, NodeTypeBadge } from '../../components/Badge'
import { Card, Stat } from '../../components/Card'
import { chart, hhmm } from '../../components/chartTheme'
import { EmptyState } from '../../components/EmptyState'
import { ErrorBox } from '../../components/ErrorBox'
import { KeyPrefix } from '../../components/CopyText'
import { KeyValueList } from '../../components/KeyValue'
import { NodeName } from '../../components/NodeName'
import { PageHeader } from '../../components/PageHeader'
import { RelativeTime } from '../../components/RelativeTime'
import { SnrPill } from '../../components/SignalPill'
import { LoadingBlock } from '../../components/Spinner'
import { Table, TableContainer, TBody, Td, Th, THead, Tr } from '../../components/Table'
import { radioStateStyle } from '../../layout/Shell'
import { bandwidthKHz, battery, bytes, duration, freqMHz, num } from '../../lib/format'
import { PACKET_LIMIT_NOTE } from '../../lib/packetLimit'

const TYPES: { key: NodeTypeName; label: string }[] = [
  { key: 'repeater', label: 'Repeaters' },
  { key: 'chat', label: 'Companions' },
  { key: 'room', label: 'Rooms' },
  { key: 'sensor', label: 'Sensors' },
]

function RadioCard() {
  const { data, isLoading, error } = useRadio()
  if (isLoading) return <Card title="My radio"><LoadingBlock /></Card>
  if (error || !data) return <Card title="My radio"><ErrorBox error={error} /></Card>
  const st = data.state
  const s = radioStateStyle(st.state)
  const self = st.self
  const dev = st.device
  const core = data.stats.core
  return (
    <Card
      title="My radio"
      actions={
        <span className="inline-flex items-center gap-1.5 text-xs">
          <span className={`h-2 w-2 rounded-full ${s.dot}`} aria-hidden="true" />
          <span className={s.text}>{s.label}</span>
          <span className="text-zinc-500">
            since <RelativeTime ms={Date.parse(st.since)} />
          </span>
        </span>
      }
    >
      {st.error && <p className="mb-2 rounded border border-red-900/60 bg-red-950/30 px-2 py-1 text-xs text-red-300">{st.error}</p>}
      <KeyValueList
        items={[
          { k: 'Node', v: self?.name ?? '—' },
          { k: 'Public key', v: self ? <KeyPrefix value={self.public_key} chars={16} /> : '—' },
          { k: 'Endpoint', v: <span className="font-mono text-xs">{st.endpoint}</span> },
          { k: 'Device', v: dev ? `${dev.model}` : '—' },
          { k: 'Firmware', v: dev ? `${dev.firmware_version} (${dev.build_date})` : '—' },
          { k: 'LoRa settings', v: self ? <span className="font-mono text-xs">{freqMHz(self.freq_khz)} · SF{self.sf} · {bandwidthKHz(self.bandwidth_hz)} · CR{self.cr} · {self.tx_power} dBm</span> : '—' },
          { k: 'Battery', v: battery(core?.battery_mv ?? st.battery?.battery_mv) },
          { k: 'Uptime', v: duration(core?.uptime_secs) },
          { k: 'Last RX', v: st.last_rx_at ? <RelativeTime ms={Date.parse(st.last_rx_at)} /> : '—' },
          { k: 'Reconnects', v: st.reconnects },
        ]}
      />
    </Card>
  )
}

function ActivityCharts({ buckets }: { buckets: { ts: number; count: number; avg_snr: number | null }[] }) {
  if (buckets.length === 0) return <EmptyState title="No packets in the last 24 hours" />
  return (
    <div className="space-y-2">
      <div>
        <p className="mb-1 text-xs text-zinc-400">Packets per 5 minutes</p>
        <div className="h-36" role="img" aria-label="Packets received per 5-minute bucket over the last 24 hours">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={buckets} margin={{ top: 4, right: 8, bottom: 0, left: -16 }} barCategoryGap={1}>
              <CartesianGrid stroke={chart.grid} vertical={false} />
              <XAxis dataKey="ts" tickFormatter={hhmm} tick={chart.tick} stroke={chart.axis} minTickGap={40} />
              <YAxis allowDecimals={false} tick={chart.tick} stroke={chart.axis} width={44} />
              <Tooltip {...chart.tooltip} labelFormatter={(v) => hhmm(Number(v))} formatter={(v) => [v, 'packets']} />
              <Bar dataKey="count" fill={chart.accentFill} radius={[2, 2, 0, 0]} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
      <div>
        <p className="mb-1 text-xs text-zinc-400">Average SNR (dB)</p>
        <div className="h-28" role="img" aria-label="Average packet SNR per 5-minute bucket">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={buckets} margin={{ top: 4, right: 8, bottom: 0, left: -16 }}>
              <CartesianGrid stroke={chart.grid} vertical={false} />
              <XAxis dataKey="ts" tickFormatter={hhmm} tick={chart.tick} stroke={chart.axis} minTickGap={40} />
              <YAxis tick={chart.tick} stroke={chart.axis} width={44} />
              <Tooltip {...chart.tooltip} labelFormatter={(v) => hhmm(Number(v))} formatter={(v) => [typeof v === 'number' ? `${v.toFixed(1)} dB` : '—', 'avg SNR']} />
              <Line dataKey="avg_snr" stroke={chart.secondary} strokeWidth={2} dot={false} connectNulls isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  )
}

/** Airtime counters are cumulative seconds; turn consecutive samples into a
 * duty-cycle percentage per interval. Counter resets (reboot) are skipped. */
export function airtimeSeries(samples: RadioSample[]): { ts: number; tx: number | null; rx: number | null; noise: number | null }[] {
  const out: { ts: number; tx: number | null; rx: number | null; noise: number | null }[] = []
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]
    const p = samples[i - 1]
    let tx: number | null = null
    let rx: number | null = null
    if (p) {
      const dt = (s.ts - p.ts) / 1000
      if (dt > 0) {
        if (s.tx_air_secs !== null && p.tx_air_secs !== null && s.tx_air_secs >= p.tx_air_secs) tx = Math.min(100, ((s.tx_air_secs - p.tx_air_secs) / dt) * 100)
        if (s.rx_air_secs !== null && p.rx_air_secs !== null && s.rx_air_secs >= p.rx_air_secs) rx = Math.min(100, ((s.rx_air_secs - p.rx_air_secs) / dt) * 100)
      }
    }
    out.push({ ts: s.ts, tx, rx, noise: s.noise_floor })
  }
  return out
}

function RadioCharts() {
  const q = useQuery({ queryKey: qk.samples('24h'), queryFn: () => api.radioSamples('24h'), staleTime: 5 * 60_000 })
  if (q.isLoading) return <LoadingBlock />
  if (q.error) return <ErrorBox error={q.error} />
  const data = airtimeSeries(q.data ?? [])
  if (data.length === 0) return <EmptyState title="No radio samples yet" hint="Samples are recorded periodically while the radio is connected." />
  return (
    <div className="space-y-2">
      <div>
        <p className="mb-1 text-xs text-zinc-400">Noise floor (dBm)</p>
        <div className="h-28" role="img" aria-label="Radio noise floor over the last 24 hours">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: -16 }}>
              <CartesianGrid stroke={chart.grid} vertical={false} />
              <XAxis dataKey="ts" type="number" domain={['dataMin', 'dataMax']} scale="time" tickFormatter={hhmm} tick={chart.tick} stroke={chart.axis} minTickGap={40} />
              <YAxis domain={['auto', 'auto']} tick={chart.tick} stroke={chart.axis} width={44} />
              <Tooltip {...chart.tooltip} labelFormatter={(v) => hhmm(Number(v))} formatter={(v) => [v === null ? '—' : `${v} dBm`, 'noise floor']} />
              <Line dataKey="noise" stroke={chart.accent} strokeWidth={2} dot={false} connectNulls isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
      <div>
        <p className="mb-1 text-xs text-zinc-400">
          Airtime (% of interval) — <span className="text-emerald-400">TX</span> / <span className="text-sky-400">RX</span>
        </p>
        <div className="h-28" role="img" aria-label="Transmit and receive airtime duty cycle">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={{ top: 4, right: 8, bottom: 0, left: -16 }}>
              <CartesianGrid stroke={chart.grid} vertical={false} />
              <XAxis dataKey="ts" type="number" domain={['dataMin', 'dataMax']} scale="time" tickFormatter={hhmm} tick={chart.tick} stroke={chart.axis} minTickGap={40} />
              <YAxis tick={chart.tick} stroke={chart.axis} width={44} unit="%" />
              <Tooltip
                {...chart.tooltip}
                labelFormatter={(v) => hhmm(Number(v))}
                formatter={(v, name) => [typeof v === 'number' ? `${v.toFixed(2)}%` : '—', name === 'tx' ? 'TX airtime' : 'RX airtime']}
              />
              <Line dataKey="tx" stroke={chart.accent} strokeWidth={2} dot={false} connectNulls isAnimationActive={false} />
              <Line dataKey="rx" stroke={chart.secondary} strokeWidth={2} dot={false} connectNulls isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  )
}

function RecentNodes({ contacts }: { contacts: Contact[] }) {
  const live = useQuery<LiveAdvert[]>({ queryKey: qk.liveAdverts, queryFn: () => [], initialData: [], staleTime: Infinity })
  const newest = [...contacts].sort((a, b) => b.first_seen - a.first_seen).slice(0, 8)
  const adverts = (live.data ?? []).slice(0, 8)
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <div>
        <p className="mb-1 text-xs font-medium tracking-wide text-zinc-400 uppercase">Adverts heard (live)</p>
        {adverts.length === 0 ? (
          <p className="py-4 text-xs text-zinc-500">Waiting for adverts…</p>
        ) : (
          <ul className="divide-y divide-zinc-800/70">
            {adverts.map((a, i) => (
              <li key={`${a.contact.public_key}-${a.ts}-${i}`} className="flex items-center justify-between gap-2 py-1.5 text-sm">
                <span className="flex min-w-0 items-center gap-2">
                  <NodeName id={a.contact.public_key} />
                  {a.isNew && <Badge tone="emerald">new</Badge>}
                </span>
                <span className="flex shrink-0 items-center gap-2 text-xs text-zinc-400">
                  <SnrPill snr={a.contact.last_snr} />
                  <RelativeTime ms={a.ts} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <p className="mb-1 text-xs font-medium tracking-wide text-zinc-400 uppercase">Newest nodes</p>
        {newest.length === 0 ? (
          <p className="py-4 text-xs text-zinc-500">No nodes yet.</p>
        ) : (
          <ul className="divide-y divide-zinc-800/70">
            {newest.map((c) => (
              <li key={c.public_key} className="flex items-center justify-between gap-2 py-1.5 text-sm">
                <span className="flex min-w-0 items-center gap-2">
                  <NodeName id={c.public_key} />
                  <NodeTypeBadge type={c.type} />
                </span>
                <span className="shrink-0 text-xs text-zinc-400">
                  first seen <RelativeTime secs={c.first_seen} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

function runTarget(r: DiagRun): string {
  const p = r.params as { repeater?: string; hops?: string[] }
  if (p.repeater) return p.repeater
  if (p.hops) return p.hops.join(' → ')
  return ''
}

function RecentRuns() {
  const q = useQuery({ queryKey: qk.diagRuns, queryFn: () => api.diagRuns(50) })
  const runs = (q.data ?? []).slice(0, 6)
  if (q.isLoading) return <LoadingBlock />
  if (q.error) return <ErrorBox error={q.error} />
  if (runs.length === 0) return <EmptyState title="No diagnostic runs yet" action={<Link className="text-sm text-emerald-400 hover:underline" to="/diagnostics/link-test">Start a link test</Link>} />
  return (
    <TableContainer label="Recent diagnostic runs">
      <Table>
        <THead>
          <tr>
            <Th>Run</Th>
            <Th>Kind</Th>
            <Th>Target</Th>
            <Th>Status</Th>
            <Th>Started</Th>
          </tr>
        </THead>
        <TBody>
          {runs.map((r) => (
            <Tr key={r.id}>
              <Td>
                <Link className="font-mono text-xs text-emerald-400 hover:underline" to={`/diagnostics/runs/${r.id}`}>
                  #{r.id}
                </Link>
              </Td>
              <Td className="text-xs">{r.kind.replace('_', ' ')}</Td>
              <Td className="max-w-40">{runTarget(r) && (r.kind === 'link_test' ? <NodeName id={runTarget(r)} /> : <span className="font-mono text-xs">{runTarget(r)}</span>)}</Td>
              <Td>
                <Badge tone={r.status === 'done' ? 'emerald' : r.status === 'running' ? 'sky' : r.status === 'failed' ? 'red' : 'neutral'}>{r.status}</Badge>
              </Td>
              <Td className="text-xs text-zinc-400">
                <RelativeTime ms={r.started_at} />
              </Td>
            </Tr>
          ))}
        </TBody>
      </Table>
    </TableContainer>
  )
}

export default function OverviewPage() {
  const stats = useQuery({ queryKey: qk.stats, queryFn: api.statsOverview, refetchInterval: 60_000 })
  const contacts = useAllContacts()
  const s = stats.data
  const sum = (k: 'heard_1h' | 'heard_24h' | 'total') => Object.values(s?.contacts ?? {}).reduce((n, t) => n + (t?.[k] ?? 0), 0)
  const packets24 = Object.values(s?.packets_24h ?? {}).reduce((n, v) => n + v, 0)
  return (
    <div className="space-y-4">
      <PageHeader title="Overview" subtitle="Mesh activity seen by this companion radio" />
      {stats.error && <ErrorBox error={stats.error} title="Statistics unavailable" />}
      <p className="rounded-md border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-400">{PACKET_LIMIT_NOTE}</p>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Nodes heard 1h" value={s ? num(sum('heard_1h')) : '…'} hint={s ? `${num(sum('total'))} known` : undefined} />
        <Stat label="Nodes heard 24h" value={s ? num(sum('heard_24h')) : '…'} />
        <Stat label="Messages 24h" value={s ? num(s.messages_24h.total) : '…'} hint={s ? `${s.messages_24h.dm} DM · ${s.messages_24h.channel} channel` : undefined} />
        <Stat label="Packets 24h" value={s ? num(packets24) : '…'} hint={s ? `DB ${bytes(s.db_bytes)}` : undefined} />
      </div>
      <div className="grid gap-4 xl:grid-cols-3">
        <div className="xl:col-span-1">
          <RadioCard />
        </div>
        <Card title="Packet activity (24h)" className="xl:col-span-2">
          {stats.isLoading ? <LoadingBlock /> : <ActivityCharts buckets={s?.activity ?? []} />}
        </Card>
      </div>
      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="Nodes by type" flush>
          <TableContainer label="Nodes by type">
            <Table>
              <THead>
                <tr>
                  <Th>Type</Th>
                  <Th className="text-right">1h</Th>
                  <Th className="text-right">24h</Th>
                  <Th className="text-right">Known</Th>
                  <Th className="text-right">On radio</Th>
                </tr>
              </THead>
              <TBody>
                {TYPES.map((t) => {
                  const v = s?.contacts?.[t.key]
                  return (
                    <Tr key={t.key}>
                      <Td>
                        <Link to={`/nodes?type=${t.key}`} className="hover:text-emerald-400 hover:underline">
                          {t.label}
                        </Link>
                      </Td>
                      <Td className="text-right font-mono tabular-nums">{num(v?.heard_1h ?? 0)}</Td>
                      <Td className="text-right font-mono tabular-nums">{num(v?.heard_24h ?? 0)}</Td>
                      <Td className="text-right font-mono tabular-nums text-zinc-400">{num(v?.total ?? 0)}</Td>
                      <Td className="text-right font-mono tabular-nums text-zinc-400">{num(v?.on_radio ?? 0)}</Td>
                    </Tr>
                  )
                })}
              </TBody>
            </Table>
          </TableContainer>
          <div className="border-t border-zinc-800 px-3 py-2 text-xs text-zinc-400">
            Packet types (24h):{' '}
            {Object.entries(s?.packets_24h ?? {})
              .sort((a, b) => b[1] - a[1])
              .map(([k, v]) => `${k} ${v}`)
              .join(' · ') || '—'}
          </div>
        </Card>
        <Card title="Noise floor & airtime (24h)" className="xl:col-span-2">
          <RadioCharts />
        </Card>
      </div>
      <div className="grid gap-4 xl:grid-cols-3">
        <Card title="Recent adverts & new nodes" className="xl:col-span-2">
          {contacts.isLoading ? <LoadingBlock /> : <RecentNodes contacts={contacts.data ?? []} />}
        </Card>
        <Card title="Recent diagnostic runs" flush actions={<Link to="/diagnostics/runs" className="text-xs text-emerald-400 hover:underline">All runs</Link>}>
          <RecentRuns />
        </Card>
      </div>
    </div>
  )
}
