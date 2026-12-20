// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import clsx from 'clsx'
import type { Reachability, RepeaterStatus } from '../../../api/types'
import { battery, duration, relativeTime } from '../../../lib/format'
import { isStale } from './reachText'

export interface Figure {
  id: string
  label: string
  value: string
  /** Where the number comes from, in words. */
  source: string
  /** Unix ms of the reading; null when the source gives no time. */
  at: number | null
  stale: boolean
}

/** Beyond this a reading counts as stale: twice the poll interval, else an hour. */
function windowSecs(reach: Reachability): number {
  return reach.expected_interval_secs ? reach.expected_interval_secs * 2 : 3600
}

/** The compact figures of the header, each with its source and age. A figure with no reading is left out, never shown as zero. */
export function keyFigures(args: { reach: Reachability; status?: RepeaterStatus; statusAt: number | null; lastSnr: number | null; lastSeenMs: number | null; now: number }): Figure[] {
  const { reach, status, statusAt, lastSnr, lastSeenMs, now } = args
  const w = windowSecs(reach)
  const out: Figure[] = []
  if (status && typeof status.noise_floor === 'number') out.push({ id: 'noise', label: 'Noise floor at repeater', value: `${status.noise_floor} dBm`, source: 'status reply', at: statusAt, stale: isStale(statusAt, w, now) })
  if (reach.route === 'direct' && lastSnr !== null) out.push({ id: 'snr', label: 'Last SNR at my radio', value: `${lastSnr.toFixed(1)} dB`, source: 'last packet heard', at: lastSeenMs, stale: isStale(lastSeenMs, w, now) })
  if (status && typeof status.uptime_secs === 'number') out.push({ id: 'uptime', label: 'Uptime', value: duration(status.uptime_secs), source: 'status reply', at: statusAt, stale: isStale(statusAt, w, now) })
  if (reach.clock_skew_secs !== null && reach.clock_skew_secs !== undefined) {
    const s = reach.clock_skew_secs
    const word = s === 0 ? 'in step' : s > 0 ? 'ahead' : 'behind'
    out.push({ id: 'skew', label: 'Clock skew', value: s === 0 ? 'in step' : `${duration(Math.abs(s))} ${word}`, source: `advert clock${reach.clock_status && reach.clock_status !== 'ok' ? `, ${reach.clock_status}` : ''}`, at: null, stale: false })
  }
  if (status && status.battery_mv) out.push({ id: 'battery', label: 'Battery', value: battery(status.battery_mv), source: 'status reply', at: statusAt, stale: isStale(statusAt, w, now) })
  return out
}

export function KeyFigures({ figures, now = Date.now() }: { figures: Figure[]; now?: number }) {
  if (figures.length === 0) return <p className="text-xs text-zinc-400">No figures yet: request status to read noise floor, uptime and battery from the repeater.</p>
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3 lg:grid-cols-5">
      {figures.map((f) => (
        <div key={f.id} className={clsx('min-w-0', f.stale && 'opacity-60')} data-figure={f.id} data-stale={f.stale ? 'true' : undefined}>
          <dt className="truncate text-[11px] font-medium tracking-wide text-zinc-400 uppercase">{f.label}</dt>
          <dd className="text-base font-semibold text-zinc-100 tabular-nums">{f.value}</dd>
          <dd className="truncate text-[11px] text-zinc-400">
            {f.source}
            {f.at ? `, ${relativeTime(f.at, now)}` : ''}
            {f.stale ? ', old' : ''}
          </dd>
        </div>
      ))}
    </dl>
  )
}
