// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../../api/client'
import { qk } from '../../../api/queryKeys'
import type { Marker, MarkerCreate, MarkerPatch } from '../../../api/types'
import { useToast } from '../../../components/Toast'

/** A node's markers, oldest first. */
export function useMarkers(key: string) {
  return useQuery({ queryKey: qk.contactMarkers(key), queryFn: (): Promise<Marker[]> => api.contactMarkers(key), staleTime: 30_000 })
}

/**
 * Create, edit and delete a node's markers. Every write refreshes the list
 * (qk.contactMarkers) so the charts redraw. The aiming view calls
 * `create.mutateAsync({ kind: 'antenna', label, readings })` for a position.
 */
export function useMarkerActions(key: string) {
  const qc = useQueryClient()
  const toast = useToast()
  const done = () => qc.invalidateQueries({ queryKey: qk.contactMarkers(key) })
  const create = useMutation({
    mutationFn: (m: MarkerCreate) => api.createMarker(key, m),
    onSuccess: () => done(),
    onError: (e) => toast.error('Could not save the marker', e),
  })
  const patch = useMutation({
    mutationFn: ({ id, ...p }: MarkerPatch & { id: number }) => api.patchMarker(key, id, p),
    onSuccess: () => done(),
    onError: (e) => toast.error('Could not change the marker', e),
  })
  const remove = useMutation({
    mutationFn: (id: number) => api.deleteMarker(key, id),
    onSuccess: () => done(),
    onError: (e) => toast.error('Could not delete the marker', e),
  })
  return { create, patch, remove }
}
