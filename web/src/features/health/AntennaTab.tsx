// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useQuery } from '@tanstack/react-query'
import { Compass } from 'lucide-react'
import { Link } from 'react-router'
import { api } from '../../api/client'
import { qk } from '../../api/queryKeys'
import type { HeardNode } from '../../api/types'
import { EmptyState } from '../../components/EmptyState'
import { ErrorBox } from '../../components/ErrorBox'
import { SnrPill } from '../../components/SignalPill'
import { LoadingBlock } from '../../components/Spinner'
import { distanceIn, formatDistance, type UnitSystem } from '../../lib/format'
import { snrColor } from '../../lib/signal'
import { useUnits } from '../../lib/units'
import { niceRange, polar, SECTOR_DEG, sectorRanges } from './insights'

const S = 320
const C = S / 2
const R = C - 22

function PolarPlot({ nodes, units }: { nodes: HeardNode[]; units: UnitSystem }) {
  const farthest = distanceIn(Math.max(...nodes.map((n) => n.km)), units)
  const max = niceRange(farthest.value)
  const radius = (km: number) => (distanceIn(km, units).value / max) * R
  return (
    <svg viewBox={`0 0 ${S} ${S}`} className="mx-auto w-full max-w-md" role="img" aria-label={`Nodes heard directly, by bearing and distance, out to ${max} ${farthest.unit}`}>
      {sectorRanges(nodes).map((km, i) => {
        if (km === 0) return null
        const [x1, y1] = polar(C, C, radius(km), i * SECTOR_DEG)
        const [x2, y2] = polar(C, C, radius(km), (i + 1) * SECTOR_DEG)
        return <path key={i} d={`M${C},${C} L${x1},${y1} A${radius(km)},${radius(km)} 0 0 1 ${x2},${y2} Z`} className="fill-emerald-400/15 stroke-emerald-400/50" />
      })}
      {[1 / 3, 2 / 3, 1].map((f) => (
        <g key={f}>
          <circle cx={C} cy={C} r={R * f} fill="none" className="stroke-zinc-700" />
          <text x={C + 4} y={C - R * f + 12} className="fill-zinc-500 text-[10px]">
            {Number((max * f).toFixed(1))} {farthest.unit}
          </text>
        </g>
      ))}
      {(['N', 'E', 'S', 'W'] as const).map((d, i) => {
        const [x, y] = polar(C, C, R + 12, i * 90)
        return (
          <text key={d} x={x} y={y + 4} textAnchor="middle" className="fill-zinc-400 text-[11px]">
            {d}
          </text>
        )
      })}
      <circle cx={C} cy={C} r="3" className="fill-zinc-100" />
      {nodes.map((n) => {
        const [x, y] = polar(C, C, radius(n.km), n.bearing)
        return (
          <circle key={n.key} cx={x} cy={y} r="5" fill={snrColor(n.best_snr)} className="stroke-zinc-900" strokeWidth="1.5">
            <title>{`${n.name || n.key.slice(0, 8)}: ${formatDistance(n.km, units)} at ${Math.round(n.bearing)}°, best SNR ${n.best_snr} dB, heard ${n.count}×`}</title>
          </circle>
        )
      })}
    </svg>
  )
}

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
          <PolarPlot nodes={nodes} units={units} />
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
