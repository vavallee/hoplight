// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useQuery } from '@tanstack/react-query'
import { Activity, Clock } from 'lucide-react'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { api } from '../../api/client'
import { qk } from '../../api/queryKeys'
import type { NodeActivity, NodeClock } from '../../api/types'
import { Badge } from '../../components/Badge'
import { EmptyState } from '../../components/EmptyState'
import { ErrorBox } from '../../components/ErrorBox'
import { Select } from '../../components/Field'
import { PageHeader } from '../../components/PageHeader'
import { RelativeTime } from '../../components/RelativeTime'
import { SnrPill } from '../../components/SignalPill'
import { LoadingBlock } from '../../components/Spinner'
import { Tabs } from '../../components/Tabs'
import { duration, TIME_WINDOWS, windowToMs } from '../../lib/format'
import { AntennaTab } from './AntennaTab'
import { CollisionsTab } from './CollisionsTab'
import { EchoTab } from './EchoTab'
import { LinksTab } from './LinksTab'
import { Sparkline } from './Sparkline'


function Name({ k, name, fallback }: { k?: string; name: string; fallback: string }) {
  const label = name || fallback
  return k ? (
    <Link to={`/nodes/${k}`} className="truncate font-medium text-zinc-100 hover:text-emerald-400">
      {name || k.slice(0, 8)}
    </Link>
  ) : (
    <span className="truncate font-mono text-zinc-400">{label}</span>
  )
}

function NodeCard({ n, from, to }: { n: NodeActivity; from: number; to: number }) {
  const d = n.direct
  const distances = Object.entries(n.hops_away).sort((a, b) => Number(a[0]) - Number(b[0]))
  return (
    <li className="min-w-0 space-y-2 rounded-lg border border-zinc-800 bg-zinc-900 p-3">
      <div className="flex items-center gap-2">
        <Name k={n.key} name={n.name} fallback={n.id} />
        {n.ambiguous && (
          <Badge tone="amber" title="Some of these figures rest on a hash that several repeaters share">
            uncertain
          </Badge>
        )}
        {d && (
          <span className="ml-auto" title="Latest signal-to-noise ratio heard directly">
            <SnrPill snr={d.last_snr} />
          </span>
        )}
      </div>
      <dl className="grid grid-cols-3 gap-2 text-center">
        {[
          ['Last hour', n.relayed_1h],
          ['24 hours', n.relayed_24h],
          ['In window', n.relayed],
        ].map(([label, v]) => (
          <div key={label} className="rounded bg-zinc-950 px-1 py-1">
            <dt className="text-[10px] text-zinc-500 uppercase">{label}</dt>
            <dd className="font-mono text-sm text-zinc-100 tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="text-[11px] text-zinc-400">
        {n.last_relayed ? (
          <>
            Last relayed <RelativeTime ms={n.last_relayed} />
          </>
        ) : (
          'Has not relayed anything in this window'
        )}
        {distances.length > 0 && ` · heard at ${distances.map(([h, c]) => `hop ${h} (${c})`).join(', ')}`}
      </p>
      {d ? (
        <div>
          <p className="text-[11px] text-zinc-400">
            Heard directly {d.count}× · SNR avg {d.avg_snr.toFixed(1)} dB, range {d.min_snr} to {d.max_snr} dB
          </p>
          {d.series.length > 1 && <Sparkline signal={d} from={from} to={to} />}
        </div>
      ) : (
        <p className="text-[11px] text-zinc-500">Never heard directly in this window.</p>
      )}
    </li>
  )
}

function Repeaters({ since }: { since: string }) {
  const q = useQuery({ queryKey: qk.repeaterActivity(since), queryFn: () => api.repeaterActivity(since), refetchInterval: 60_000 })
  if (q.isLoading) return <LoadingBlock />
  if (q.error || !q.data) return <ErrorBox error={q.error} title="Could not load repeater activity" />
  if (q.data.length === 0)
    return <EmptyState icon={<Activity className="h-8 w-8" />} title="Nothing relayed or heard in this window" hint="Figures come from the packets this radio hears." />
  const to = q.dataUpdatedAt
  return (
    <>
      <p className="text-xs text-zinc-400">What your radio has heard. A quiet repeater may still be working: its traffic might not reach you.</p>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {q.data.map((n) => (
          <NodeCard key={n.id} n={n} from={to - windowToMs(since)} to={to} />
        ))}
      </ul>
    </>
  )
}

const CLOCK: Record<NodeClock['status'], { label: string; tone: 'emerald' | 'amber' | 'red' }> = {
  ok: { label: 'OK', tone: 'emerald' },
  drift: { label: 'drifting', tone: 'amber' },
  wrong: { label: 'wrong', tone: 'red' },
  unset: { label: 'never set', tone: 'red' },
}

function Clocks({ since }: { since: string }) {
  const q = useQuery({ queryKey: qk.nodeClocks(since), queryFn: () => api.nodeClocks(since), refetchInterval: 60_000 })
  if (q.isLoading) return <LoadingBlock />
  if (q.error || !q.data) return <ErrorBox error={q.error} title="Could not load clocks" />
  if (q.data.length === 0) return <EmptyState icon={<Clock className="h-8 w-8" />} title="No adverts heard in this window" hint="Clock error is measured from adverts." />
  return (
    <>
      <p className="text-xs text-zinc-400">Each node's advert time compared with when it arrived, assuming this server's clock is right.</p>
      <ul className="divide-y divide-zinc-800 rounded-lg border border-zinc-800 bg-zinc-900">
        {q.data.map((c) => (
          <li key={c.public_key} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-xs">
            <span className="flex min-w-0 flex-1 basis-40 items-center gap-2">
              <Name k={c.public_key} name={c.name} fallback={c.public_key.slice(0, 8)} />
              {c.went_back && (
                <Badge tone="amber" title="An advert carried an earlier time than the one before">
                  went back
                </Badge>
              )}
            </span>
            <span className="font-mono text-zinc-300 tabular-nums">
              {Math.abs(c.skew_secs) < 2 ? 'in step' : `${duration(Math.abs(c.skew_secs))} ${c.skew_secs > 0 ? 'ahead' : 'behind'}`}
            </span>
            <Badge tone={CLOCK[c.status].tone}>{CLOCK[c.status].label}</Badge>
            <span className="text-zinc-500">
              <RelativeTime ms={c.heard_at} />
            </span>
          </li>
        ))}
      </ul>
    </>
  )
}

const TABS = [
  { id: 'repeaters', label: 'Repeaters', view: Repeaters },
  { id: 'echoes', label: 'Echoes', view: EchoTab },
  { id: 'antenna', label: 'Antenna', view: AntennaTab },
  { id: 'links', label: 'Links', view: LinksTab },
  { id: 'hashes', label: 'Hashes', view: CollisionsTab },
  { id: 'clocks', label: 'Clocks', view: Clocks },
] as const

type Tab = (typeof TABS)[number]['id']

export default function HealthPage() {
  const [params, setParams] = useSearchParams()
  const tab = TABS.find((t) => t.id === params.get('tab')) ?? TABS[0]
  const View = tab.view
  const [since, setSince] = useState('24h')
  return (
    <div className="space-y-3">
      <PageHeader
        title="Network health"
        subtitle="What your radio hears: relays, copies, range, links and clocks."
        actions={
          <label className="flex items-center gap-2 text-xs text-zinc-400">
            Window
            <Select className="w-32 py-1 text-xs" value={since} onChange={(e) => setSince(e.target.value)}>
              {TIME_WINDOWS.map((w) => (
                <option key={w.value} value={w.value}>
                  {w.label}
                </option>
              ))}
            </Select>
          </label>
        }
      />
      <Tabs<Tab>
        label="Health views"
        value={tab.id}
        onChange={(t) => setParams({ tab: t }, { replace: true })}
        tabs={TABS.map(({ id, label }) => ({ id, label }))}
      />
      <View since={since} />
    </div>
  )
}
