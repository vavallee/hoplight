// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useQuery } from '@tanstack/react-query'
import { Compass } from 'lucide-react'
import { Link } from 'react-router'
import { api } from '../../api/client'
import { qk } from '../../api/queryKeys'
import { EmptyState } from '../../components/EmptyState'
import { ErrorBox } from '../../components/ErrorBox'
import { SnrPill } from '../../components/SignalPill'
import { LoadingBlock } from '../../components/Spinner'
import { PolarPlot } from '../../components/PolarPlot'
import { formatDistance } from '../../lib/format'
import { snrColor } from '../../lib/signal'
import { useUnits } from '../../lib/units'

export function AntennaTab({ since }: { since: string }) {
  const [units] = useUnits()
  const q = useQuery({ queryKey: qk.coverage(since), queryFn: () => api.coverage(since), refetchInterval: 60_000 })
  if (q.isLoading) return <LoadingBlock />
  if (q.error || !q.data) return <ErrorBox error={q.error} title="Could not load coverage" />
  const { nodes, has_position, unplaced } = q.data
  if (!has_position)
    return (
      <EmptyState
        icon={<Compass className="h-8 w-8" />}
        title="Your radio has no location"
        hint="Distance and bearing are measured from it. Set the position under My radio."
        action={
          <Link to="/radio" className="text-sm text-emerald-400 hover:underline">
            My radio
          </Link>
        }
      />
    )
  if (nodes.length === 0)
    return <EmptyState icon={<Compass className="h-8 w-8" />} title="No located node heard directly in this window" hint="Only adverts that reached this radio with no relay count." />
  return (
    <>
      <p className="text-xs text-zinc-400">
        Nodes whose adverts reached your radio with no relay, placed around you. A shaded wedge reaches the farthest one in that 30° sector; an empty sector means
        nothing was heard there, not that nothing can be. Point colour is the best SNR.
        {unplaced > 0 && ` ${unplaced} heard directly without a usable location.`}
      </p>
      <div className="grid gap-3 lg:grid-cols-2">
        <div className="rounded-lg border border-zinc-800 bg-zinc-900 p-3">
          <PolarPlot
            ariaLabel="Nodes heard directly, by bearing and distance"
            units={units}
            points={nodes.map((n) => ({
              id: n.key,
              km: n.km,
              bearing: n.bearing,
              color: snrColor(n.best_snr),
              title: `${n.name || n.key.slice(0, 8)}: ${formatDistance(n.km, units)} at ${Math.round(n.bearing)}°, best SNR ${n.best_snr} dB, heard ${n.count}×`,
            }))}
          />
        </div>
        <ul className="max-h-[28rem] divide-y divide-zinc-800 overflow-y-auto rounded-lg border border-zinc-800 bg-zinc-900">
          {nodes.map((n) => (
            <li key={n.key} className="flex items-center gap-3 px-3 py-2 text-xs">
              <Link to={`/nodes/${n.key}`} className="min-w-0 flex-1 truncate text-zinc-100 hover:text-emerald-400">
                {n.name || n.key.slice(0, 8)}
              </Link>
              <span className="font-mono text-zinc-400 tabular-nums">
                {formatDistance(n.km, units)} · {Math.round(n.bearing)}°
              </span>
              <SnrPill snr={n.best_snr} />
            </li>
          ))}
        </ul>
      </div>
    </>
  )
}
