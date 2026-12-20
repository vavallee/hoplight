// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { skipToken, useQuery } from '@tanstack/react-query'
import { api } from '../../../api/client'
import { qk } from '../../../api/queryKeys'
import type { RepeaterStatus } from '../../../api/types'

/** The newest status the repeater reported: the one just requested in this session, else the newest stored. `at` is Unix ms. */
export function useLatestStatus(key: string): { status: RepeaterStatus | undefined; at: number | null } {
  const latest = useQuery<RepeaterStatus>({ queryKey: qk.repeaterStatus(key), queryFn: skipToken, staleTime: Infinity })
  const history = useQuery({ queryKey: qk.contactHistory(key, 'status'), queryFn: () => api.contactHistory<RepeaterStatus>(key, 'status', '168h', 1) })
  const stored = history.data?.[0]
  if (latest.data && (!stored || latest.dataUpdatedAt >= stored.ts)) return { status: latest.data, at: latest.dataUpdatedAt }
  return { status: stored?.data, at: stored?.ts ?? null }
}
