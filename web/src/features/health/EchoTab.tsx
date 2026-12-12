// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useQuery } from '@tanstack/react-query'
import { Radio } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../api/client'
import { qk } from '../../api/queryKeys'
import { EmptyState } from '../../components/EmptyState'
import { ErrorBox } from '../../components/ErrorBox'
import { RelativeTime } from '../../components/RelativeTime'
import { LoadingBlock } from '../../components/Spinner'
import { payloadTypeName } from '../../lib/nodes'
import { EchoCopies } from './EchoPlot'

export function EchoTab({ since }: { since: string }) {
  const q = useQuery({ queryKey: qk.echoes(since), queryFn: () => api.echoes(since), refetchInterval: 60_000 })
  const [hash, setHash] = useState<string | null>(null)
  if (q.isLoading) return <LoadingBlock />
  if (q.error || !q.data) return <ErrorBox error={q.error} title="Could not load packets" />
  if (q.data.length === 0)
    return <EmptyState icon={<Radio className="h-8 w-8" />} title="No packet was heard twice in this window" hint="Copies arrive when several repeaters in range rebroadcast a flood." />
  const open = q.data.find((e) => e.hash === hash) ?? q.data[0]!
  return (
    <>
      <p className="text-xs text-zinc-400">Flood packets your radio heard more than once: which repeaters rebroadcast them, and in what order.</p>
      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <ul className="max-h-[28rem] divide-y divide-zinc-800 overflow-y-auto rounded-lg border border-zinc-800 bg-zinc-900">
          {q.data.map((e) => (
            <li key={e.hash}>
              <button
                type="button"
                aria-pressed={e.hash === open.hash}
                onClick={() => setHash(e.hash)}
                className={`flex w-full flex-col gap-0.5 px-3 py-2 text-left text-xs hover:bg-zinc-800 ${e.hash === open.hash ? 'bg-zinc-800' : ''}`}
              >
                <span className="truncate text-zinc-100">{e.summary || payloadTypeName(e.payload_type)}</span>
                <span className="text-zinc-500">
                  {e.copies} copies · {e.paths} path{e.paths === 1 ? '' : 's'} · {e.spread_ms} ms · <RelativeTime ms={e.first_at} />
                </span>
              </button>
            </li>
          ))}
        </ul>
        <div className="min-w-0 space-y-2 rounded-lg border border-zinc-800 bg-zinc-900 p-3">
          <h2 className="text-sm break-words text-zinc-100">{open.summary || payloadTypeName(open.payload_type)}</h2>
          <EchoCopies hash={open.hash} around={open.first_at} />
        </div>
      </div>
    </>
  )
}
