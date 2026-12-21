// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useCallback, useMemo } from 'react'
import { useSearchParams } from 'react-router'
import { readStoredPref, writeStoredPref } from '../../../lib/storedPref'
import { DEFAULT_PRESET, isPreset, type PresetId } from './page/range'

/** Where this browser keeps the last range preset the user chose. */
export const RANGE_STORE = 'hoplight.workbench.range'

export const VIEWS = ['links', 'experiment', 'manage', 'aim'] as const
export type WorkbenchView = (typeof VIEWS)[number]

export interface WorkbenchState {
  view: WorkbenchView
  /** The preset span ("7d" when absent); from and to, when both or either is set, override it. */
  range: PresetId
  /** Custom time range, Unix ms; null for the preset. */
  from: number | null
  to: number | null
  /** The selected neighbour (hash or key). */
  sel: string | null
  /** The timeline playhead, Unix ms; null is "now" (live). */
  cursor: number | null
}

const num = (v: string | null): number | null => {
  if (v === null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null
}

/**
 * Read the workbench state from URL search params; invalid values fall back to
 * defaults. `storedRange` is the preset this browser remembers: it applies only
 * when the URL names no range, so a shared link shows what its sender saw.
 */
export function parseWorkbenchState(p: URLSearchParams, storedRange?: string | null): WorkbenchState {
  const v = p.get('view')
  const view = (VIEWS as readonly string[]).includes(v ?? '') ? (v as WorkbenchView) : 'links'
  let from = num(p.get('from'))
  let to = num(p.get('to'))
  if (from !== null && to !== null && from >= to) {
    from = null
    to = null
  }
  const sel = p.get('sel')
  const r = p.get('range')
  const fallback = r === null && isPreset(storedRange) ? storedRange : DEFAULT_PRESET
  return { view, range: isPreset(r) ? r : fallback, from, to, sel: sel ? sel : null, cursor: num(p.get('cursor')) }
}

/** Write a patch into search params, leaving every other param alone. The range is always written, so a link carries it. */
export function applyWorkbenchPatch(p: URLSearchParams, patch: Partial<WorkbenchState>): URLSearchParams {
  const next = new URLSearchParams(p)
  const put = (k: string, v: string | number | null | undefined) => {
    if (v === null || v === undefined || v === '') next.delete(k)
    else next.set(k, String(v))
  }
  if ('view' in patch) put('view', patch.view === 'links' ? null : patch.view)
  if ('from' in patch) put('from', patch.from)
  if ('to' in patch) put('to', patch.to)
  if ('sel' in patch) put('sel', patch.sel)
  if ('range' in patch) put('range', patch.range)
  if ('cursor' in patch) put('cursor', patch.cursor)
  return next
}

/**
 * The workbench's view, time range and selection, kept in the URL so a link
 * reproduces what is on screen. The only writer of these params.
 */
export function useWorkbenchState() {
  const [params, setParams] = useSearchParams()
  const state = useMemo(() => parseWorkbenchState(params, readStoredPref(RANGE_STORE)), [params])
  const set = useCallback(
    (patch: Partial<WorkbenchState>) => {
      if (patch.range) writeStoredPref(RANGE_STORE, patch.range)
      setParams((cur) => applyWorkbenchPatch(cur, patch), { replace: true })
    },
    [setParams],
  )
  const link = useCallback(() => (typeof window === 'undefined' ? '' : window.location.href), [])
  return { state, set, link }
}
