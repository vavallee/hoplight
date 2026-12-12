// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useQuery } from '@tanstack/react-query'
import { Hash } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { api } from '../../api/client'
import { qk } from '../../api/queryKeys'
import type { HashWidth } from '../../api/types'
import { EmptyState } from '../../components/EmptyState'
import { ErrorBox } from '../../components/ErrorBox'
import { LoadingBlock } from '../../components/Spinner'

const percent = (n: number, of: number) => (of === 0 ? '—' : `${Math.round((n / of) * 100)}%`)

export function CollisionsTab({ since }: { since: string }) {
  const q = useQuery({ queryKey: qk.collisions(since), queryFn: () => api.collisions(since), refetchInterval: 60_000 })
  const [bytes, setBytes] = useState(1)
  if (q.isLoading) return <LoadingBlock />
  if (q.error || !q.data) return <ErrorBox error={q.error} title="Could not load hash collisions" />
  const { repeaters, widths } = q.data
  if (repeaters === 0) return <EmptyState icon={<Hash className="h-8 w-8" />} title="No repeater heard in this window" hint="Hashes are compared across the repeaters and rooms you have heard." />
  const open: HashWidth | undefined = widths.find((w) => w.bytes === bytes)
  return (
    <>
      <p className="text-xs text-zinc-400">
        A packet names each relay by the first 1, 2 or 3 bytes of its key. Compared here across the {repeaters} repeaters and rooms heard in this window.
      </p>
      <ul className="grid gap-3 sm:grid-cols-3">
        {widths.map((w) => (
          <li key={w.bytes} className="min-w-0">
            <button
              type="button"
              aria-pressed={w.bytes === bytes}
              onClick={() => setBytes(w.bytes)}
              className={`w-full space-y-1 rounded-lg border bg-zinc-900 p-3 text-left ${w.bytes === bytes ? 'border-emerald-500' : 'border-zinc-800 hover:border-zinc-600'}`}
            >
              <span className="block text-xs text-zinc-400">
                {w.bytes}-byte hashes
              </span>
              <span className="block font-mono text-2xl text-zinc-100 tabular-nums">{percent(w.shared, repeaters)}</span>
              <span className="block text-xs text-zinc-400">of repeaters share their hash ({w.shared})</span>
              <span className="block text-[11px] text-zinc-500">
                {w.hops === 0
                  ? 'No hops received at this size'
                  : `${percent(w.ambiguous, w.hops)} of ${w.hops} received hops were ambiguous, ${percent(w.unknown, w.hops)} matched no known repeater`}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {open && open.groups.length === 0 && <p className="text-xs text-zinc-400">No two of these repeaters share a {open.bytes}-byte hash.</p>}
      {open && open.groups.length > 0 && (
        <ul className="divide-y divide-zinc-800 rounded-lg border border-zinc-800 bg-zinc-900">
          {open.groups.map((g) => (
            <li key={g.prefix} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-3 py-2 text-xs">
              <span className="font-mono text-zinc-100">{g.prefix}</span>
              <span className="flex min-w-0 flex-1 basis-48 flex-wrap gap-x-3">
                {g.nodes.map((n) => (
                  <Link key={n.key} to={`/nodes/${n.key}`} className="text-zinc-300 hover:text-emerald-400">
                    {n.name || n.key.slice(0, 8)}
                  </Link>
                ))}
              </span>
              <span className="text-zinc-500">{g.heard > 0 ? `in ${g.heard} received hop${g.heard === 1 ? '' : 's'}` : 'not seen in traffic'}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
