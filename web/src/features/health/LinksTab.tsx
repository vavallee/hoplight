// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useQuery } from '@tanstack/react-query'
import { ArrowLeftRight } from 'lucide-react'
import { api } from '../../api/client'
import { qk } from '../../api/queryKeys'
import type { Link as MeshLink, LinkDirection } from '../../api/types'
import { Badge } from '../../components/Badge'
import { EmptyState } from '../../components/EmptyState'
import { ErrorBox } from '../../components/ErrorBox'
import { LoadingBlock } from '../../components/Spinner'
import { snrColor } from '../../lib/signal'

/** dB difference at which a link counts as one-sided. */
const LOPSIDED = 6
const SOURCE: Record<string, string> = { trace: 'trace', neighbor: 'neighbour table', advert: 'advert' }

// LoRa SNR runs from about −20 to +15 dB; bars share that scale.
const width = (snr: number) => `${Math.max(2, Math.min(100, ((snr + 20) / 35) * 100))}%`

function Bar({ from, to, d }: { from: string; to: string; d: LinkDirection }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_4.5rem] items-center gap-2" title={`${d.count} reading(s): ${d.sources.map((s) => SOURCE[s] ?? s).join(', ')}`}>
      <div className="min-w-0">
        <p className="truncate text-[11px] text-zinc-400">
          {from} → {to}
        </p>
        <div className="h-2 rounded bg-zinc-800">
          <div className="h-2 rounded" style={{ width: width(d.snr), backgroundColor: snrColor(d.snr) }} />
        </div>
      </div>
      <span className="text-right font-mono text-xs text-zinc-200 tabular-nums">{d.snr.toFixed(1)} dB</span>
    </div>
  )
}

function LinkCard({ l }: { l: MeshLink }) {
  const gap = Math.abs(l.delta)
  return (
    <li className="min-w-0 space-y-2 rounded-lg border border-zinc-800 bg-zinc-900 p-3">
      <div className="flex flex-wrap items-center gap-2">
        {gap > LOPSIDED ? (
          <Badge tone="amber" title={`${l.delta > 0 ? l.b.name : l.a.name} hears better than the other end`}>
            one-sided by {gap.toFixed(1)} dB
          </Badge>
        ) : (
          <Badge tone="emerald">balanced, {gap.toFixed(1)} dB apart</Badge>
        )}
        {l.uncertain && (
          <Badge title="One end rests on a short hash that several repeaters share, or that none is known by">uncertain</Badge>
        )}
      </div>
      <Bar from={l.a.name} to={l.b.name} d={l.ab} />
      <Bar from={l.b.name} to={l.a.name} d={l.ba} />
    </li>
  )
}

export function LinksTab({ since }: { since: string }) {
  const q = useQuery({ queryKey: qk.links(since), queryFn: () => api.links(since), refetchInterval: 60_000 })
  if (q.isLoading) return <LoadingBlock />
  if (q.error || !q.data) return <ErrorBox error={q.error} title="Could not load links" />
  const { links, one_way } = q.data
  if (links.length === 0)
    return (
      <EmptyState
        icon={<ArrowLeftRight className="h-8 w-8" />}
        title="No link measured in both directions"
        hint="Trace a path out and back (for example a1, b2, a1), or fetch a repeater's neighbour table."
      />
    )
  return (
    <>
      <p className="text-xs text-zinc-400">
        Each bar is the SNR at which the far end heard the near one (median of the readings). A large gap points at a noisy site, a deaf receiver or a poor antenna at
        one end.{one_way > 0 && ` ${one_way} more link${one_way === 1 ? ' is' : 's are'} measured one way only.`}
      </p>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {links.map((l) => (
          <LinkCard key={`${l.a.id}-${l.b.id}`} l={l} />
        ))}
      </ul>
    </>
  )
}
