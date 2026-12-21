// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useCallback, useMemo } from 'react'
import { useSearchParams } from 'react-router'
import { readStoredPref, writeStoredPref } from '../../../../lib/storedPref'
import { parseSort, type SortSpec } from './model'

/** Where this browser keeps the last neighbour sort, as "key:dir". */
export const SORT_STORE = 'hoplight.workbench.sort'

/**
 * The Direct lane's sort. The URL (`sort`, `dir`) wins, so a link shows what
 * its sender saw; with none, the one this browser last chose; else the weakest
 * margin first. Choosing writes both.
 */
export function useDirectSort() {
  const [params, setParams] = useSearchParams()
  const key = params.get('sort')
  const dir = params.get('dir')
  const sort = useMemo(() => parseSort(key, dir, readStoredPref(SORT_STORE)), [key, dir])
  const setSort = useCallback(
    (next: SortSpec) => {
      writeStoredPref(SORT_STORE, `${next.key}:${next.dir}`)
      setParams(
        (cur) => {
          const p = new URLSearchParams(cur)
          p.set('sort', next.key)
          p.set('dir', next.dir)
          return p
        },
        { replace: true },
      )
    },
    [setParams],
  )
  return { sort, setSort }
}
