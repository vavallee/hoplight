// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useMutationState } from '@tanstack/react-query'
import type { InFlight } from './RouteStrip'

/** Mutation key for every request that transmits to one repeater; the route strip watches it. */
export const requestKey = (key: string, what: string) => ['workbench', 'request', key, what] as const

/** After this long a failure is no longer "the last request". */
const FAILED_FOR_MS = 120_000

/** Whether a request to this repeater is on its way, and whether the newest one failed to return. */
export function useInFlight(key: string): InFlight {
  const all = useMutationState({
    filters: { mutationKey: ['workbench', 'request', key] },
    select: (m) => ({ status: m.state.status, at: m.state.submittedAt, what: String(m.options.mutationKey?.[3] ?? 'request') }),
  })
  const newest = [...all].sort((a, b) => b.at - a.at)[0]
  const pending = all.filter((m) => m.status === 'pending').sort((a, b) => a.at - b.at)[0]
  if (pending) return { active: true, startedAt: pending.at, failed: false, what: pending.what }
  if (newest && newest.status === 'error' && Date.now() - newest.at < FAILED_FOR_MS) return { active: false, startedAt: newest.at, failed: true, what: newest.what }
  return { active: false, startedAt: null, failed: false }
}
