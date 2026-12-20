// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { History } from 'lucide-react'
import { asOfLabel } from './stateAt'

/**
 * Says a block shows the page as it stood at the playhead, not now: the words
 * "as of" and the time (never colour alone), and a way back. Renders nothing
 * while live.
 */
export function AsOfBadge({ asOf, onBack }: { asOf: number | null; onBack: () => void }) {
  if (asOf === null) return null
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 rounded-md border border-amber-400/60 bg-amber-400/10 px-2 py-1 text-xs font-medium text-amber-100" data-testid="as-of-badge">
      <History className="h-3.5 w-3.5" aria-hidden="true" />
      {asOfLabel(asOf)}, not live
      <button type="button" onClick={onBack} className="min-h-11 rounded px-2 underline hover:text-white focus-visible:outline-2 focus-visible:outline-emerald-500 sm:min-h-6">
        Back to now
      </button>
    </span>
  )
}
