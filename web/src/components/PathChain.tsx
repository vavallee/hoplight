// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import clsx from 'clsx'
import { ChevronRight } from 'lucide-react'
import { Fragment, useState } from 'react'
import { Link } from 'react-router'
import type { PathHop } from '../api/types'
import { hopLabel, isUncertain } from '../lib/paths'

const CHOSEN_BY: Record<PathHop['by'], string> = {
  unique: 'The only known repeater with this hash',
  link: 'Chosen from links seen elsewhere',
  distance: 'Chosen as the closest match',
  recent: 'Chosen as the most recently heard match',
  unknown: 'No known repeater has this hash',
}

const chip = 'inline-flex max-w-full items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] leading-4'

/** A path as wrapping chips: sender, each relay, receiver. Dashed chips are
 * guesses; tapping one lists everything its hash could mean. */
export function PathChain({ hops, from, to }: { hops: PathHop[]; from?: string; to?: string }) {
  const [open, setOpen] = useState<number | null>(null)
  const parts = [
    ...(from ? [{ end: from }] : []),
    ...hops.map((hop, i) => ({ hop, i })),
    ...(to ? [{ end: to }] : []),
  ]
  const detail = open === null ? undefined : hops[open]
  return (
    <div className="min-w-0 space-y-1">
      <ol className="flex flex-wrap items-center gap-y-1" aria-label="Path">
        {parts.map((p, n) => (
          <Fragment key={n}>
            {n > 0 && (
              <li aria-hidden="true" className="text-zinc-600">
                <ChevronRight className="h-3 w-3" />
              </li>
            )}
            <li className="max-w-full min-w-0">
              {'end' in p ? (
                <span className={clsx(chip, 'border-transparent text-zinc-400')}>
                  <span className="truncate">{p.end}</span>
                </span>
              ) : (
                <button
                  type="button"
                  aria-expanded={open === p.i}
                  title={CHOSEN_BY[p.hop.by]}
                  onClick={() => setOpen(open === p.i ? null : p.i)}
                  className={clsx(
                    chip,
                    'hover:border-emerald-500',
                    isUncertain(p.hop) ? 'border-dashed border-amber-600/70 text-amber-200' : 'border-zinc-700 text-zinc-100',
                  )}
                >
                  <span className="truncate">{hopLabel(p.hop)}</span>
                  {p.hop.name && <span className="font-mono text-zinc-500">{p.hop.hash}</span>}
                </button>
              )}
            </li>
          </Fragment>
        ))}
      </ol>
      {detail && (
        <p className="text-[11px] break-words text-zinc-400">
          {CHOSEN_BY[detail.by]}.{' '}
          {(detail.candidates ?? (detail.key ? [{ key: detail.key, name: detail.name ?? '' }] : [])).map((c, i) => (
            <Fragment key={c.key}>
              {i > 0 && ', '}
              <Link to={`/nodes/${c.key}`} className="text-emerald-400 hover:underline">
                {c.name || c.key.slice(0, 8)}
              </Link>
            </Fragment>
          ))}
        </p>
      )}
    </div>
  )
}
