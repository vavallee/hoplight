// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useMemo, useSyncExternalStore } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api } from './client'
import { qk } from './queryKeys'
import type { Channel, Contact } from './types'
import { wsClient, type WsSnapshot } from './ws'

export function useWsStatus(): WsSnapshot {
  return useSyncExternalStore(wsClient.subscribeStatus, wsClient.getSnapshot, wsClient.getSnapshot)
}

/** Radio state + last stats; kept live by WebSocket events. */
export function useRadio() {
  return useQuery({ queryKey: qk.radio, queryFn: api.radio, staleTime: 60_000, refetchInterval: 120_000 })
}

/** All contacts, unfiltered. Shared by name resolution everywhere. */
export function useAllContacts() {
  return useQuery({ queryKey: qk.contacts({}), queryFn: () => api.contacts({}), staleTime: 30_000 })
}

export function useChannels() {
  return useQuery({ queryKey: qk.channels, queryFn: () => api.channels(false), staleTime: 60_000 })
}

export interface ContactIndex {
  byKey: Map<string, Contact>
  /** Resolve a hop/key prefix (any length) to a unique contact, else undefined. */
  resolve: (prefix: string) => Contact | undefined
  /** All contacts whose key starts with the prefix. */
  matches: (prefix: string) => Contact[]
  /** Friendly label for a key or prefix: name if unique, else the prefix. */
  label: (prefix: string) => string
}

export function buildContactIndex(contacts: Contact[] | undefined): ContactIndex {
  const list = contacts ?? []
  const byKey = new Map(list.map((c) => [c.public_key.toLowerCase(), c]))
  const cache = new Map<string, Contact[]>()
  const matches = (prefix: string) => {
    const p = prefix.toLowerCase()
    if (!p) return []
    let hit = cache.get(p)
    if (!hit) {
      const exact = byKey.get(p)
      hit = exact ? [exact] : list.filter((c) => c.public_key.startsWith(p))
      cache.set(p, hit)
    }
    return hit
  }
  const resolve = (prefix: string) => {
    const m = matches(prefix)
    if (m.length === 1) return m[0]
    // Prefer repeaters/rooms for hop prefixes when exactly one qualifies.
    const relays = m.filter((c) => c.type === 2 || c.type === 3)
    return relays.length === 1 ? relays[0] : undefined
  }
  const label = (prefix: string) => {
    const c = resolve(prefix)
    return c?.name || prefix
  }
  return { byKey, resolve, matches, label }
}

// One index per contacts array, shared by every component that resolves
// names (a packet table can render hundreds of NodeName cells).
const indexCache = new WeakMap<Contact[], ContactIndex>()
const emptyIndex = buildContactIndex([])

export function useContactIndex(): ContactIndex {
  const { data } = useAllContacts()
  return useMemo(() => {
    if (!data) return emptyIndex
    let idx = indexCache.get(data)
    if (!idx) {
      idx = buildContactIndex(data)
      indexCache.set(data, idx)
    }
    return idx
  }, [data])
}

export function useChannelMap(): Map<string, Channel> {
  const { data } = useChannels()
  return useMemo(() => new Map((data ?? []).map((c) => [String(c.id), c])), [data])
}
