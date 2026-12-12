// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useQuery } from '@tanstack/react-query'
import { api } from '../../api/client'
import { qk } from '../../api/queryKeys'
import type { Packet } from '../../api/types'
import { ErrorBox } from '../../components/ErrorBox'
import { LoadingBlock } from '../../components/Spinner'
import { hopLabel, isUncertain } from '../../lib/paths'
import { snrColor } from '../../lib/signal'
import { echoRows } from './insights'

/** Every copy of one flood packet on a time axis, one row per relay path.
 * Drawn with HTML rows so long paths wrap instead of shrinking the text. */
export function EchoPlot({ copies }: { copies: Packet[] }) {
  const { rows, span } = echoRows(copies)
  const pct = (ms: number) => `${(ms / span) * 100}%`
  return (
    <figure className="space-y-1" aria-label="Copies of this packet by arrival time and relay path">
      <ul className="space-y-1">
        {rows.map((r) => (
          <li key={r.path} className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] items-center gap-2 text-xs">
            <span className="min-w-0 break-words text-zinc-300">
              {r.hops.length === 0 ? 'heard from the sender' : r.hops.map((h) => `${hopLabel(h)}${isUncertain(h) ? '?' : ''}`).join(' › ')}
            </span>
            <span className="relative mr-2 ml-2 block h-5 border-b border-zinc-800">
              {r.copies.map((c) => {
                const text = `+${c.after} ms, SNR ${c.snr === null ? 'unknown' : `${c.snr} dB`}`
                return (
                  <span
                    key={c.id}
                    role="img"
                    aria-label={text}
                    title={text}
                    className="absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-zinc-900"
                    style={{ left: pct(c.after), backgroundColor: snrColor(c.snr) }}
                  />
                )
              })}
            </span>
          </li>
        ))}
      </ul>
      <div className="grid grid-cols-[minmax(0,9rem)_minmax(0,1fr)] gap-2 text-[10px] text-zinc-500">
        <span />
        <span className="mr-2 ml-2 flex justify-between">
          <span>0 ms</span>
          <span>{Math.round(span / 2)} ms</span>
          <span>{span} ms</span>
        </span>
      </div>
      <figcaption className="text-[11px] text-zinc-500">
        Time after the first copy. Dot colour is the SNR: green 5 dB and up, amber down to −5 dB, red below. A “?” marks a relay whose short hash fits several
        repeaters.
      </figcaption>
    </figure>
  )
}

/** Loads the copies of one packet hash and plots them. */
export function EchoCopies({ hash, around }: { hash: string; around: number }) {
  const q = useQuery({ queryKey: qk.echoCopies(hash), queryFn: () => api.packets({ hash, limit: 200 }) })
  if (q.isLoading) return <LoadingBlock />
  if (q.error || !q.data) return <ErrorBox error={q.error} title="Could not load the copies" />
  // The same content can be sent again later; keep the copies of this sending.
  const copies = q.data.filter((p) => p.route_type <= 1 && Math.abs(p.received_at - around) <= 5 * 60_000)
  if (copies.length < 2) return <p className="text-xs text-zinc-500">Only one copy of this packet was heard.</p>
  return <EchoPlot copies={copies} />
}
