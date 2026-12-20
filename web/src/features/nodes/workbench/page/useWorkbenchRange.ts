// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useCallback, useMemo } from 'react'
import { useNow } from '../../../../components/RelativeTime'
import { useWorkbenchState } from '../useWorkbenchState'
import { brushPatch, isDefaultRange, presetPatch, rangeLabel, rangeParams, resolveRange, sinceHours, type PresetId } from './range'

/**
 * The one time range of the page, kept in the URL (range, from, to). Every
 * chart reads it from here; any chart's brush calls `brush`. `now` ticks every
 * few seconds, so a live range moves with the clock.
 */
export function useWorkbenchRange() {
  const { state, set } = useWorkbenchState()
  const now = Math.max(useNow(), 0)
  const range = useMemo(() => resolveRange(state, now), [state, now])
  const setPreset = useCallback((id: PresetId) => set({ ...presetPatch(id), cursor: null }), [set])
  const setCustom = useCallback((from: number, to: number) => set({ ...brushPatch(from, to), cursor: null }), [set])
  /** A brushed span on any chart; ignored when too narrow. */
  const brush = useCallback(
    (a: number, b: number) => {
      const p = brushPatch(a, b)
      if (p) set({ ...p, cursor: null })
    },
    [set],
  )
  const reset = useCallback(() => set({ ...presetPatch('7d'), cursor: null }), [set])
  return {
    range,
    now,
    isDefault: isDefaultRange(state),
    label: rangeLabel(range),
    /** Whole hours from the start of the range to now, for endpoints that take `since`. */
    sinceHours: sinceHours(range, now),
    /** The query for the route endpoints. */
    params: rangeParams(range),
    setPreset,
    setCustom,
    brush,
    reset,
  }
}
