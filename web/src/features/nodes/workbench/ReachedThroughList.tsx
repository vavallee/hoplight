// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { CircleHelp } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { absoluteTime, relativeTime } from '../../../lib/format'
import type { ReachedNode } from '../../../api/remoteTypes'
import { reachedText } from './remoteModel'

const SHOWN = 8

function Row({ n, now }: { n: ReachedNode; now: number }) {
  return (
    <li className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 border-t border-zinc-800 py-2 first:border-t-0" data-reached={n.key}>
      <div className="min-w-0">
        <Link to={`/nodes/${n.key}`} className="font-medium text-emerald-300 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-emerald-400">
          {n.name || n.key.slice(0, 8)}
        </Link>
        {n.ambiguous && (
          <span className="ml-2 inline-flex items-center gap-1 rounded bg-amber-500/10 px-1.5 py-0.5 text-xs text-amber-200 ring-1 ring-amber-500/40 ring-inset">
            <CircleHelp className="h-3 w-3" aria-hidden="true" />
            not certain
          </span>
        )}
        <p className="text-xs text-zinc-300">{reachedText(n)}</p>
      </div>
      <p className="shrink-0 text-xs text-zinc-300" title={absoluteTime(n.last_seen)}>
        last seen {relativeTime(n.last_seen, now)}
      </p>
    </li>
  )
}

/** Nodes whose route, or whose adverts, pass through this repeater, each with its hop position, evidence and last seen. */
export function ReachedThroughList({ nodes, now }: { nodes: ReachedNode[]; now: number }) {
  const [all, setAll] = useState(false)
  if (nodes.length === 0)
    return (
      <p className="text-sm text-zinc-300" data-testid="reached-empty">
        No node was seen reaching through this repeater in this range: none has a stored route that passes it, and no advert heard arrived with its hash in the path.
      </p>
    )
  const shown = all ? nodes : nodes.slice(0, SHOWN)
  return (
    <div>
      <ul aria-label="Nodes reached through this repeater">
        {shown.map((n) => (
          <Row key={n.key} n={n} now={now} />
        ))}
      </ul>
      {nodes.length > SHOWN && (
        <button type="button" onClick={() => setAll((v) => !v)} aria-expanded={all} className="mt-1 rounded-md border border-zinc-600 px-2.5 py-1 text-xs font-medium text-zinc-100 hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-emerald-400">
          {all ? 'Show fewer' : `Show all ${nodes.length}`}
        </button>
      )}
    </div>
  )
}
