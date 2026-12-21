// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { api } from '../../../../api/client'
import { useContactIndex, useRadio } from '../../../../api/hooks'
import { qk } from '../../../../api/queryKeys'
import type { Contact } from '../../../../api/types'
import { buildDirectRows, sortRows, type DirectRow } from '../direct/model'

const H = 3_600_000

/** The repeater's direct neighbours, weakest first, from the same stored readings the Links view uses; plus its route and the radio's spreading factor. */
export function useAimTargets(contact: Contact) {
  const key = contact.public_key
  const idx = useContactIndex()
  const radio = useRadio()
  const links = useQuery({ queryKey: qk.contactLinks(key, '168h'), queryFn: () => api.contactLinks(key, '168h'), refetchInterval: 60_000 })
  const stored = useQuery({ queryKey: qk.storedNeighbours(key), queryFn: () => api.storedNeighbours(key) })
  const reach = useQuery({ queryKey: qk.contactReachability(key), queryFn: () => api.contactReachability(key), refetchInterval: 60_000 })
  const radioSf = radio.data?.state.self?.sf ?? null
  const radioName = radio.data?.state.self?.name || 'My radio'
  const rows: DirectRow[] = useMemo(() => {
    const now = Date.now()
    return sortRows(
      buildDirectRows({
        samples: links.data ?? [],
        stored: stored.data ?? [],
        resolveKey: (p) => idx.resolve(p)?.public_key.toLowerCase() ?? p,
        nameOf: (k) => idx.byKey.get(k)?.name || idx.resolve(k)?.name || k.slice(0, 8),
        radioSf,
        from: now - 168 * H,
        to: now,
        now,
        staleMs: 6 * H,
      }),
      { key: 'margin', dir: 'asc' },
    )
  }, [links.data, stored.data, idx, radioSf])
  return { rows, reach: reach.data ?? null, radioSf, radioName, loading: links.isLoading || stored.isLoading || reach.isLoading }
}
