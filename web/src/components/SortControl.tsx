// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { ArrowDownNarrowWide, ArrowUpNarrowWide } from 'lucide-react'
import { useId } from 'react'
import { Select } from './Field'

export interface SortOption {
  value: string
  label: string
}

/**
 * A sort dropdown with one button that flips the order. The button says the
 * order in words ("Weakest first"), so it never has to be decoded from an arrow.
 * `dirLabel` is that wording; `descending` only picks the arrow.
 */
export function SortControl({
  label,
  options,
  value,
  dirLabel,
  descending = false,
  onKey,
  onToggle,
}: {
  label: string
  options: readonly SortOption[]
  value: string
  dirLabel: string
  descending?: boolean
  onKey: (key: string) => void
  onToggle: () => void
}) {
  const id = useId()
  const Arrow = descending ? ArrowDownNarrowWide : ArrowUpNarrowWide
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-300">
      <label htmlFor={id} className="text-zinc-400">
        {label}
      </label>
      <Select id={id} value={value} onChange={(e) => onKey(e.target.value)} className="max-w-[18rem] py-1 text-xs">
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </Select>
      <button
        type="button"
        onClick={onToggle}
        title="Change the order"
        className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 font-medium text-zinc-200 ring-1 ring-zinc-600 ring-inset hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-emerald-500"
      >
        <Arrow className="h-3.5 w-3.5" aria-hidden="true" />
        {dirLabel}
      </button>
    </div>
  )
}
