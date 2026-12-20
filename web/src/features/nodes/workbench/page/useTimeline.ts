// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useQuery } from '@tanstack/react-query'
import { useCallback, useMemo } from 'react'
import { api } from '../../../../api/client'
import { qk } from '../../../../api/queryKeys'
import type { RepeaterStatus } from '../../../../api/types'
import { statusRows } from '../../repeater/historySeries'
import { reboots } from '../../repeater/perf/series'
import { useMarkers } from '../markerHooks'
import { useWorkbenchState } from '../useWorkbenchState'
import { clampCursor, routeAt, timelineTicks } from './stateAt'
import { useWorkbenchRange } from './useWorkbenchRange'

/**
 * What the timeline needs for one repeater: the route history over the page
 * range (the same query the Remote lane makes), markers, reboots, the ticks
 * made of them, and the playhead. `asOf` is the playhead time, or null when live.
 */
export function useTimeline(key: string) {
  const r = useWorkbenchRange()
  const { state, set } = useWorkbenchState()
  const rkey = JSON.stringify(r.params)
  const history = useQuery({ queryKey: qk.contactRouteHistory(key, rkey), queryFn: () => api.contactRouteHistory(key, r.params), refetchInterval: 60_000 })
  const markers = useMarkers(key)
  const status = useQuery({
    queryKey: [...qk.contactHistory(key, 'status'), 'timeline', r.sinceHours],
    queryFn: () => api.contactHistory<RepeaterStatus>(key, 'status', `${r.sinceHours}h`, 5000),
    refetchInterval: 5 * 60_000,
  })
  const boots = useMemo(() => reboots(statusRows(status.data ?? [])), [status.data])
  const ticks = useMemo(
    () => timelineTicks({ markers: markers.data ?? [], reboots: boots, history: history.data, from: r.range.from, to: r.range.to }),
    [markers.data, boots, history.data, r.range.from, r.range.to],
  )
  const asOf = clampCursor(state.cursor, r.range)
  const setAsOf = useCallback((t: number | null) => set({ cursor: t }), [set])
  return {
    ...r,
    history: history.data ?? null,
    markers: markers.data ?? [],
    reboots: boots,
    ticks,
    asOf,
    /** The stored route at the playhead, or null when live or unknown. */
    routeThen: asOf === null ? null : routeAt(history.data, asOf),
    setAsOf,
  }
}
