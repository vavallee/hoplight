// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import clsx from 'clsx'
import type { ReactNode } from 'react'
import { CheckCircle2, CircleHelp, TriangleAlert, VolumeX, type LucideIcon } from 'lucide-react'
import type { Reachability, ReachabilityState } from '../../../api/types'
import { relativeTime } from '../../../lib/format'
import { reachExplanation, reachHeadline } from './reachText'

const STYLE: Record<ReachabilityState, { icon: LucideIcon; chip: string }> = {
  answering: { icon: CheckCircle2, chip: 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/40' },
  heard_not_answering: { icon: TriangleAlert, chip: 'bg-amber-500/10 text-amber-300 ring-amber-500/40' },
  silent: { icon: VolumeX, chip: 'bg-red-500/10 text-red-300 ring-red-500/40' },
  never_replied: { icon: CircleHelp, chip: 'bg-zinc-800 text-zinc-300 ring-zinc-600' },
}

/**
 * The reachability state as icon plus words, with one plain sentence about
 * what it is based on. `fetchedAt` is when the server last answered; when that
 * is old the whole block is dimmed and says so, so a stale "Answering" cannot
 * pass for current.
 */
export function ReachChip({ reach, fetchedAt, stale, trailing, now = Date.now() }: { reach: Reachability; fetchedAt?: number; stale?: boolean; trailing?: ReactNode; now?: number }) {
  const { icon: Icon, chip } = STYLE[reach.state]
  return (
    <div className={clsx('min-w-0', stale && 'opacity-60')} data-stale={stale ? 'true' : undefined} data-state={reach.state}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className={clsx('inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm font-semibold ring-1 ring-inset', chip)}>
          <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{reachHeadline(reach, now)}</span>
        </span>
        {trailing}
        {stale && fetchedAt ? <span className="text-xs text-amber-300">as of {relativeTime(fetchedAt, now)}: could not refresh</span> : null}
      </div>
      <p className="mt-1.5 text-xs text-zinc-300">{reachExplanation(reach, now)}</p>
    </div>
  )
}
