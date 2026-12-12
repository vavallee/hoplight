// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { RefreshCw } from 'lucide-react'
import { useMemo, useState } from 'react'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api } from '../../../api/client'
import { qk } from '../../../api/queryKeys'
import type { Contact, RepeaterStatus } from '../../../api/types'
import { Gate } from '../../../auth/Gate'
import { Button } from '../../../components/Button'
import { Card } from '../../../components/Card'
import { ErrorBox } from '../../../components/ErrorBox'
import { Segmented } from '../../../components/Field'
import { KeyValueList, type KV } from '../../../components/KeyValue'
import { RelativeTime } from '../../../components/RelativeTime'
import { RssiPill, SnrPill } from '../../../components/SignalPill'
import { absoluteTime, battery, clockTime, duration, num } from '../../../lib/format'
import { chartTheme } from '../nodeUtils'

type Metric = 'battery' | 'noise' | 'snr' | 'rssi' | 'queue' | 'air'

const METRICS: { value: Metric; label: string; unit: string; pick: (s: RepeaterStatus) => number | null }[] = [
  { value: 'battery', label: 'Battery', unit: ' V', pick: (s) => (s.battery_mv ? s.battery_mv / 1000 : null) },
  { value: 'noise', label: 'Noise at repeater', unit: ' dBm', pick: (s) => s.noise_floor },
  { value: 'snr', label: 'SNR at repeater', unit: ' dB', pick: (s) => s.last_snr },
  { value: 'rssi', label: 'RSSI at repeater', unit: ' dBm', pick: (s) => s.last_rssi },
  { value: 'queue', label: 'TX queue', unit: '', pick: (s) => s.tx_queue_len },
  { value: 'air', label: 'TX air %', unit: ' %', pick: (s) => (s.uptime_secs ? (100 * s.tx_air_secs) / s.uptime_secs : null) },
]

function statusItems(s: RepeaterStatus): KV[] {
  const opt = (v: number | undefined) => (v === undefined ? undefined : num(v))
  return [
    { k: 'Battery', v: battery(s.battery_mv) },
    { k: 'Uptime', v: duration(s.uptime_secs) },
    { k: 'Noise floor at repeater', v: `${s.noise_floor} dBm` },
    { k: 'RSSI of last packet it heard', v: <RssiPill rssi={s.last_rssi} /> },
    { k: 'SNR of last packet it heard', v: <SnrPill snr={s.last_snr} /> },
    { k: 'TX queue', v: s.tx_queue_len },
    { k: 'Packets received', v: num(s.packets_recv) },
    { k: 'Packets sent', v: num(s.packets_sent) },
    { k: 'Received flood / direct', v: `${num(s.recv_flood)} / ${num(s.recv_direct)}` },
    { k: 'Sent flood / direct', v: `${num(s.sent_flood)} / ${num(s.sent_direct)}` },
    { k: 'Duplicates flood / direct', v: `${num(s.flood_dups)} / ${num(s.direct_dups)}` },
    { k: 'TX airtime', v: `${duration(s.tx_air_secs)}${s.uptime_secs ? ` (${((100 * s.tx_air_secs) / s.uptime_secs).toFixed(2)}%)` : ''}` },
    { k: 'RX airtime', v: s.rx_air_secs !== undefined ? duration(s.rx_air_secs) : '—', hidden: s.rx_air_secs === undefined },
    { k: 'Receive errors', v: opt(s.recv_errors), hidden: s.recv_errors === undefined },
    { k: 'Error events', v: num(s.err_events) },
    { k: 'Room posts', v: opt(s.posted), hidden: s.posted === undefined },
    { k: 'Room post pushes', v: opt(s.post_push), hidden: s.post_push === undefined },
  ]
}

export function StatusCard({ contact }: { contact: Contact }) {
  const key = contact.public_key
  const qc = useQueryClient()
  const [metric, setMetric] = useState<Metric>('battery')
  const latest = useQuery<RepeaterStatus>({ queryKey: qk.repeaterStatus(key), queryFn: skipToken, staleTime: Infinity })
  const history = useQuery({ queryKey: qk.contactHistory(key, 'status'), queryFn: () => api.contactHistory<RepeaterStatus>(key, 'status', '168h') })
  const fetchStatus = useMutation({
    mutationFn: () => api.repeaterStatus(key),
    onSuccess: (s) => {
      qc.setQueryData(qk.repeaterStatus(key), s)
      void qc.invalidateQueries({ queryKey: qk.contactHistory(key, 'status') })
    },
  })
  const points = history.data ?? []
  const shown = latest.data ?? points[0]?.data
  const shownAt = latest.dataUpdatedAt || points[0]?.ts
  const m = METRICS.find((x) => x.value === metric)!
  const chart = useMemo(
    () =>
      (history.data ?? [])
        .map((p) => ({ ts: p.ts, v: p.data ? m.pick(p.data) : null }))
        .filter((p) => p.v !== null)
        .reverse(),
    [history.data, m],
  )
  return (
    <Card
      title="Status reported by the repeater"
      subtitle={shown && shownAt ? <>Its own figures, as of <RelativeTime ms={shownAt} /></> : 'Its own battery, noise and counters, requested over the mesh'}
      actions={
        <Gate perm="network:diagnose" mode="disable">
          <Button size="sm" variant="primary" icon={<RefreshCw className="h-3.5 w-3.5" />} loading={fetchStatus.isPending} onClick={() => fetchStatus.mutate()}>
            Request status
          </Button>
        </Gate>
      }
    >
      <div className="space-y-4">
        <ErrorBox error={fetchStatus.error} title="Status request failed" />
        {shown ? <KeyValueList items={statusItems(shown)} cols={2} /> : <p className="text-sm text-zinc-400">No status recorded for this node yet.</p>}
        <div>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-medium tracking-wide text-zinc-400 uppercase">History (7 days, {points.length} samples)</p>
            <Segmented label="History metric" size="xs" value={metric} onChange={setMetric} options={METRICS.map((x) => ({ value: x.value, label: x.label }))} />
          </div>
          {chart.length > 1 ? (
            <div className="h-44" role="img" aria-label={`${m.label} history`}>
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chart} margin={{ top: 4, right: 12, bottom: 0, left: -8 }}>
                  <CartesianGrid stroke={chartTheme.grid} strokeDasharray="3 3" />
                  <XAxis dataKey="ts" type="number" domain={['dataMin', 'dataMax']} tickFormatter={(v: number) => clockTime(v).slice(0, 5)} stroke={chartTheme.axis} fontSize={11} />
                  <YAxis stroke={chartTheme.axis} fontSize={11} domain={['auto', 'auto']} width={52} />
                  <Tooltip
                    contentStyle={chartTheme.tooltip}
                    labelFormatter={(v) => absoluteTime(Number(v))}
                    formatter={(v) => [`${typeof v === 'number' ? Number(v.toFixed(2)) : String(v)}${m.unit}`, m.label]}
                  />
                  <Line type="monotone" dataKey="v" stroke="#34d399" strokeWidth={1.5} dot={{ r: 2 }} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <p className="text-xs text-zinc-500">{history.isLoading ? 'Loading history…' : 'Not enough samples to chart. Each status request adds one.'}</p>
          )}
          <ErrorBox error={history.error} title="Could not load history" />
        </div>
      </div>
    </Card>
  )
}
