// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import clsx from 'clsx'

const sizes = { xs: 'h-3 w-3 border', sm: 'h-4 w-4 border-2', md: 'h-6 w-6 border-2', lg: 'h-8 w-8 border-2' }

export function Spinner({ size = 'sm', label, className }: { size?: keyof typeof sizes; label?: string; className?: string }) {
  return (
    <span role="status" aria-live="polite" className={clsx('inline-flex items-center gap-2 text-zinc-400', className)}>
      <span aria-hidden="true" className={clsx('animate-spin rounded-full border-zinc-600 border-t-emerald-400', sizes[size])} />
      {label ? <span className="text-sm">{label}</span> : <span className="sr-only">Loading</span>}
    </span>
  )
}

export function LoadingBlock({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center py-10">
      <Spinner label={label} />
    </div>
  )
}
