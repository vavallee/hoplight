// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { Timer } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { TxPacing } from '../../../api/types'

/** Milliseconds until the next transmission may start; 0 when ready. */
export function remainingMs(p: TxPacing, fetchedAt: number, now: number): number {
  return Math.max(0, p.next_slot_in_ms - Math.max(0, now - fetchedAt))
}

export function paceText(p: TxPacing, remaining: number): string {
  const wait = remaining <= 0 ? 'Ready to transmit' : `Next transmit in ${Math.ceil(remaining / 1000)} s`
  const q = p.queued > 0 ? `, ${p.queued} ahead in the queue` : ''
  return wait + q
}

/** Transmit pacing: a countdown to the next slot, from `tx` on GET /diag/policy. Renders nothing when the server does not report it. */
export function PaceMeter({ pacing, fetchedAt }: { pacing: TxPacing | undefined; fetchedAt: number }) {
  const [now, setNow] = useState(() => Date.now())
  const waiting = !!pacing && remainingMs(pacing, fetchedAt, now) > 0
  useEffect(() => {
    if (!waiting) return
    const t = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(t)
  }, [waiting])
  if (!pacing) return null
  const remaining = remainingMs(pacing, fetchedAt, Math.max(now, fetchedAt))
  const spacing = Math.max(1, pacing.min_spacing_secs * 1000)
  const filled = remaining <= 0 ? 1 : Math.min(1, Math.max(0, 1 - remaining / spacing))
  return (
    <div className="min-w-0 text-xs text-zinc-300" data-testid="pace-meter">
      <div className="flex items-center gap-1.5">
        <Timer className="h-3.5 w-3.5 shrink-0 text-zinc-400" aria-hidden="true" />
        <span role="status">{paceText(pacing, remaining)}</span>
      </div>
      <div className="mt-1 h-1.5 w-full max-w-48 overflow-hidden rounded bg-zinc-800" aria-hidden="true">
        <div className="h-full rounded bg-emerald-500" style={{ width: `${Math.round(filled * 100)}%` }} />
      </div>
      <div className="mt-0.5 text-zinc-400">min spacing {pacing.min_spacing_secs} s</div>
    </div>
  )
}
