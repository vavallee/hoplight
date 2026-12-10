// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import clsx from 'clsx'
import type { ReactNode } from 'react'

export interface KV {
  k: ReactNode
  v: ReactNode
  hidden?: boolean
}

/** Dense definition list for device/status fields. */
export function KeyValueList({ items, className, cols = 1 }: { items: KV[]; className?: string; cols?: 1 | 2 | 3 }) {
  return (
    <dl
      className={clsx(
        'grid gap-x-6 gap-y-1.5 text-sm',
        cols === 2 && 'sm:grid-cols-2',
        cols === 3 && 'sm:grid-cols-2 lg:grid-cols-3',
        className,
      )}
    >
      {items
        .filter((i) => !i.hidden)
        .map((i, idx) => (
          <div key={idx} className="flex min-w-0 items-baseline justify-between gap-3 border-b border-zinc-800/60 py-1 last:border-0">
            <dt className="shrink-0 text-zinc-400">{i.k}</dt>
            <dd className="min-w-0 truncate text-right text-zinc-200 tabular-nums">{i.v}</dd>
          </div>
        ))}
    </dl>
  )
}
