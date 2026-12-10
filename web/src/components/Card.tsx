// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import clsx from 'clsx'
import type { ReactNode } from 'react'

export interface CardProps {
  title?: ReactNode
  subtitle?: ReactNode
  actions?: ReactNode
  children?: ReactNode
  className?: string
  bodyClassName?: string
  /** Remove body padding (tables that run edge to edge). */
  flush?: boolean
  id?: string
}

export function Card({ title, subtitle, actions, children, className, bodyClassName, flush, id }: CardProps) {
  return (
    <section id={id} className={clsx('rounded-lg border border-zinc-800 bg-zinc-900', className)} aria-label={typeof title === 'string' ? title : undefined}>
      {(title || actions) && (
        <header className="flex min-h-10 flex-wrap items-center justify-between gap-2 border-b border-zinc-800 px-4 py-2">
          <div className="min-w-0">
            {title && <h2 className="truncate text-sm font-semibold text-zinc-100">{title}</h2>}
            {subtitle && <p className="truncate text-xs text-zinc-400">{subtitle}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={clsx(!flush && 'p-4', bodyClassName)}>{children}</div>
    </section>
  )
}

/** Compact KPI tile. */
export function Stat({ label, value, hint, tone }: { label: ReactNode; value: ReactNode; hint?: ReactNode; tone?: 'good' | 'warn' | 'bad' }) {
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900 px-4 py-3">
      <div className="text-xs font-medium uppercase tracking-wide text-zinc-400">{label}</div>
      <div
        className={clsx(
          'mt-1 font-mono text-2xl font-semibold tabular-nums',
          tone === 'good' ? 'text-emerald-400' : tone === 'warn' ? 'text-amber-400' : tone === 'bad' ? 'text-red-400' : 'text-zinc-100',
        )}
      >
        {value}
      </div>
      {hint && <div className="mt-0.5 text-xs text-zinc-400">{hint}</div>}
    </div>
  )
}
