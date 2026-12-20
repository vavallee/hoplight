// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useCallback, useMemo } from 'react'
import { useSearchParams } from 'react-router'

export const VIEWS = ['links', 'experiment', 'manage', 'aim'] as const
export type WorkbenchView = (typeof VIEWS)[number]

export interface WorkbenchState {
  view: WorkbenchView
  /** Time range, Unix ms; null for the page's default range. */
  from: number | null
  to: number | null
  /** The selected neighbour (hash or key). */
  sel: string | null
}

const num = (v: string | null): number | null => {
  if (v === null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null
}

/** Read the workbench state from URL search params; invalid values fall back to defaults. */
export function parseWorkbenchState(p: URLSearchParams): WorkbenchState {
  const v = p.get('view')
  const view = (VIEWS as readonly string[]).includes(v ?? '') ? (v as WorkbenchView) : 'links'
  let from = num(p.get('from'))
  let to = num(p.get('to'))
  if (from !== null && to !== null && from >= to) {
    from = null
    to = null
  }
  const sel = p.get('sel')
  return { view, from, to, sel: sel ? sel : null }
}

/** Write a patch into search params, leaving every other param alone and omitting defaults. */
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
  return next
}

/**
 * The workbench's view, time range and selection, kept in the URL so a link
 * reproduces what is on screen. The only writer of these params.
 */
export function useWorkbenchState() {
  const [params, setParams] = useSearchParams()
  const state = useMemo(() => parseWorkbenchState(params), [params])
  const set = useCallback(
    (patch: Partial<WorkbenchState>) => setParams((cur) => applyWorkbenchPatch(cur, patch), { replace: true }),
    [setParams],
  )
  const link = useCallback(() => (typeof window === 'undefined' ? '' : window.location.href), [])
  return { state, set, link }
}
