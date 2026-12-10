// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { AlertTriangle } from 'lucide-react'
import { ApiError } from '../api/client'
import { errorMessage } from './Toast'

/** Inline error block for failed queries/mutations. */
export function ErrorBox({ error, title = 'Request failed', className }: { error: unknown; title?: string; className?: string }) {
  if (!error) return null
  const status = error instanceof ApiError ? error.status : undefined
  const hint =
    status === 503
      ? 'The radio is not connected.'
      : status === 504
        ? 'No reply over the air. The node may be out of range or busy; try again.'
        : status === 403
          ? 'You do not have permission for this action.'
          : undefined
  return (
    <div role="alert" className={'flex items-start gap-2 rounded-md border border-red-900/60 bg-red-950/30 px-3 py-2 text-sm ' + (className ?? '')}>
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" aria-hidden="true" />
      <div className="min-w-0">
        <p className="font-medium text-red-300">{title}</p>
        <p className="break-words text-red-200/80">{errorMessage(error)}</p>
        {hint && <p className="mt-0.5 text-xs text-zinc-400">{hint}</p>}
      </div>
    </div>
  )
}
