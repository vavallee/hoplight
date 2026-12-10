// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import clsx from 'clsx'
import { useRef, type KeyboardEvent, type ReactNode } from 'react'

export interface TabDef<T extends string = string> {
  id: T
  label: ReactNode
  badge?: ReactNode
  hidden?: boolean
  disabled?: boolean
  title?: string
}

/** Accessible tab bar (roving focus, arrow keys). Content is rendered by the
 * caller; give panels id `${idPrefix}-panel-${id}` if you want aria-controls. */
export function Tabs<T extends string>({ tabs, value, onChange, label, idPrefix = 'tab', className }: { tabs: TabDef<T>[]; value: T; onChange: (id: T) => void; label: string; idPrefix?: string; className?: string }) {
  const visible = tabs.filter((t) => !t.hidden)
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const onKey = (e: KeyboardEvent, i: number) => {
    let n = -1
    if (e.key === 'ArrowRight') n = (i + 1) % visible.length
    else if (e.key === 'ArrowLeft') n = (i - 1 + visible.length) % visible.length
    else if (e.key === 'Home') n = 0
    else if (e.key === 'End') n = visible.length - 1
    if (n >= 0) {
      e.preventDefault()
      refs.current[n]?.focus()
      if (!visible[n].disabled) onChange(visible[n].id)
    }
  }
  return (
    <div role="tablist" aria-label={label} className={clsx('flex flex-wrap gap-1 border-b border-zinc-800 sm:flex-nowrap sm:overflow-x-auto', className)}>
      {visible.map((t, i) => {
        const active = t.id === value
        return (
          <button
            key={t.id}
            ref={(el) => {
              refs.current[i] = el
            }}
            type="button"
            role="tab"
            id={`${idPrefix}-${t.id}`}
            aria-selected={active}
            aria-controls={`${idPrefix}-panel-${t.id}`}
            tabIndex={active ? 0 : -1}
            disabled={t.disabled}
            title={t.title}
            onClick={() => onChange(t.id)}
            onKeyDown={(e) => onKey(e, i)}
            className={clsx(
              '-mb-px inline-flex items-center gap-1.5 border-b-2 px-2 py-2 text-sm font-medium whitespace-nowrap sm:px-3 transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-500 disabled:cursor-not-allowed disabled:opacity-50',
              active ? 'border-emerald-500 text-zinc-100' : 'border-transparent text-zinc-400 hover:border-zinc-600 hover:text-zinc-200',
            )}
          >
            {t.label}
            {t.badge}
          </button>
        )
      })}
    </div>
  )
}
