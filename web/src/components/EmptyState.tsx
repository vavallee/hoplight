// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { ReactNode } from 'react'

export function EmptyState({ title, hint, action, icon }: { title: string; hint?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-4 py-12 text-center text-zinc-400">
      {icon && <div className="mb-3 text-zinc-500" aria-hidden="true">{icon}</div>}
      <p className="text-sm font-medium text-zinc-300">{title}</p>
      {hint && <p className="mt-1 max-w-md text-xs">{hint}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}
