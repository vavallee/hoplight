// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import clsx from 'clsx'
import type { LinkSample } from '../../../../api/types'
import { NodeName } from '../../../../components/NodeName'
import { RelativeTime } from '../../../../components/RelativeTime'
import { peerSummaries, type PeerSummary } from './series'

/** A change counts as better or worse only past 2 dB: single SNR readings
 * scatter by about that much. */
const SNR_STEP = 2

function Snr({ now, before }: { now: number | null; before: number | null }) {
  const d = now !== null && before !== null ? now - before : null
  const tone = d === null || Math.abs(d) < SNR_STEP ? 'text-zinc-500' : d > 0 ? 'text-emerald-400' : 'text-red-400'
  return (
    <span className="inline-flex items-baseline gap-1.5">
      <span className="text-zinc-100">{now === null ? '—' : `${now.toFixed(1)} dB`}</span>
      {d !== null && (
        <span className={clsx('text-[11px]', tone)}>
          {d > 0 ? '+' : ''}
          {d.toFixed(1)}
          {Math.abs(d) >= SNR_STEP && <span className="ml-1">{d > 0 ? 'better' : 'worse'}</span>}
        </span>
      )}
    </span>
  )
}

function Replies({ s }: { s: PeerSummary | undefined }) {
  if (!s || s.sent === 0) return <span className="text-zinc-500">—</span>
  return (
    <span>
      {s.ok}/{s.sent}
    </span>
  )
}

/**
 * Every neighbour with link data in the span: trace replies and the median
 * SNR each way, now and in the span before, so a change of antenna or site
 * shows as a column of better or worse.
 */
export function NeighbourLinks({ links, span, prev, prevLabel }: { links: LinkSample[]; span: [number, number]; prev: [number, number] | null; prevLabel: string | null }) {
  const now = peerSummaries(links, span[0], span[1] + 1)
  const before = prev ? peerSummaries(links, prev[0], prev[1]) : new Map<string, PeerSummary>()
  const peers = [...new Set([...now.keys(), ...before.keys()])].sort((a, b) => (now.get(b)?.ok ?? 0) - (now.get(a)?.ok ?? 0) || (now.get(b)?.rx ?? -99) - (now.get(a)?.rx ?? -99))
  return (
    <div className="min-w-0 rounded-md border border-zinc-800 bg-zinc-950/40 p-3 md:col-span-2 2xl:col-span-3">
      <h4 className="text-xs font-medium text-zinc-200">Neighbour links</h4>
      <p className="mb-2 text-[11px] text-zinc-500">
        Trace replies and median SNR each way in this span{prevLabel ? `, with the change from ${prevLabel}` : ''}. A change under {SNR_STEP} dB is within the scatter of single readings.
      </p>
      {peers.length === 0 ? (
        <p className="py-4 text-center text-xs text-zinc-500">No traces or neighbour readings in this range. A link test adds both.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="text-left text-[11px] text-zinc-400">
              <tr>
                <th className="py-1 pr-3 font-medium">Neighbour</th>
                <th className="py-1 pr-3 text-right font-medium">Replies</th>
                {prev && <th className="py-1 pr-3 text-right font-medium">Before</th>}
                <th className="py-1 pr-3 font-medium" title="SNR at which the neighbour heard the repeater">
                  Neighbour hears repeater
                </th>
                <th className="py-1 pr-3 font-medium" title="SNR at which the repeater heard the neighbour">
                  Repeater hears neighbour
                </th>
                <th className="py-1 font-medium">Last heard</th>
              </tr>
            </thead>
            <tbody className="font-mono tabular-nums">
              {peers.map((p) => {
                const n = now.get(p)
                const b = before.get(p)
                return (
                  <tr key={p} className="border-t border-zinc-800/60">
                    <td className="py-1 pr-3 font-sans">
                      <NodeName id={p} showPrefix />
                    </td>
                    <td className="py-1 pr-3 text-right text-zinc-100">
                      <Replies s={n} />
                    </td>
                    {prev && (
                      <td className="py-1 pr-3 text-right text-zinc-400">
                        <Replies s={b} />
                      </td>
                    )}
                    <td className="py-1 pr-3">
                      <Snr now={n?.tx ?? null} before={prev ? (b?.tx ?? null) : null} />
                    </td>
                    <td className="py-1 pr-3">
                      <Snr now={n?.rx ?? null} before={prev ? (b?.rx ?? null) : null} />
                    </td>
                    <td className="py-1 font-sans text-zinc-400">{n?.last ? <RelativeTime ms={n.last} /> : '—'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
