// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import clsx from 'clsx'
import type { ReactNode } from 'react'
import { NODE_BADGE, typeLabel, typeNameOf } from '../lib/nodes'

export type BadgeTone = 'neutral' | 'emerald' | 'amber' | 'red' | 'sky' | 'violet'

const tones: Record<BadgeTone, string> = {
  neutral: 'bg-zinc-800 text-zinc-300 ring-zinc-700',
  emerald: 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/30',
  amber: 'bg-amber-500/10 text-amber-300 ring-amber-500/30',
  red: 'bg-red-500/10 text-red-300 ring-red-500/30',
  sky: 'bg-sky-500/10 text-sky-300 ring-sky-500/30',
  violet: 'bg-violet-500/10 text-violet-300 ring-violet-500/30',
}

export function Badge({ tone = 'neutral', children, className, title }: { tone?: BadgeTone; children: ReactNode; className?: string; title?: string }) {
  return (
    <span title={title} className={clsx('inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium leading-4 ring-1 ring-inset whitespace-nowrap', tones[tone], className)}>
      {children}
    </span>
  )
}

export function NodeTypeBadge({ type }: { type: number | string }) {
  const n = typeNameOf(type)
  return <span className={clsx('inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium leading-4 ring-1 ring-inset', NODE_BADGE[n])}>{typeLabel(type)}</span>
}

/** Unread / count bubble. */
export function CountBadge({ count, label }: { count: number; label?: string }) {
  if (!count) return null
  return (
    <span aria-label={label ?? `${count} unread`} className="inline-flex min-w-5 items-center justify-center rounded-full bg-emerald-600 px-1.5 text-[11px] font-semibold leading-5 text-white">
      {count > 99 ? '99+' : count}
    </span>
  )
}
