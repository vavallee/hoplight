// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { InfiniteData, QueryClient } from '@tanstack/react-query'
import { qk } from './queryKeys'
import { typeNameOf } from '../lib/nodes'
import type {
  AdvertHeardData,
  Channel,
  Contact,
  DiagRun,
  DiagRunEventData,
  HelloData,
  LogEventData,
  NodeRequestEventData,
  Message,
  PacketEvent,
  PathResult,
  RadioResponse,
  RadioSample,
  RadioState,
  RepeaterCliEventData,
  StatusResultData,
  TelemetryResultData,
  WsEvent,
  DiscoverEntry,
} from './types'

/** Bounds for the client-side live caches. */
export const LIVE_FEED_MAX = 500
export const LIVE_ADVERTS_MAX = 100
export const LIVE_LOG_MAX = 200
export const CLI_LOG_MAX = 200

export interface LiveAdvert {
  ts: number // ms
  contact: Contact
  isNew: boolean
}

export interface LiveLogLine {
  ts: number // ms
  level: string
  msg: string
}

export interface CliLogEntry {
  ts: number // ms
  command?: string
  reply: string
  source: 'ws' | 'local'
}

/** Message thread pages are newest-first; pages[0] holds the newest. */
export type MessagePages = InfiniteData<Message[], number | undefined>

function prependBounded<T>(list: T[] | undefined, item: T, max: number): T[] {
  const next = [item, ...(list ?? [])]
  return next.length > max ? next.slice(0, max) : next
}

function upsertContactInList(list: Contact[] | undefined, c: Contact): Contact[] | undefined {
  if (!list) return list
  const i = list.findIndex((x) => x.public_key === c.public_key)
  if (i < 0) return list
  const next = list.slice()
  next[i] = c
  return next
}

function mergeRadioState(old: RadioResponse | undefined, patch: Partial<RadioState>): RadioResponse | undefined {
  if (!old) return patch.state ? { state: patch as RadioState, stats: {} } : old
  return { ...old, state: { ...old.state, ...patch } }
}

function insertMessage(data: MessagePages | undefined, m: Message): MessagePages | undefined {
  if (!data || data.pages.length === 0) return data
  for (const page of data.pages) {
    if (page.some((x) => x.id === m.id)) return replaceMessage(data, m)
  }
  const pages = data.pages.slice()
  pages[0] = [m, ...pages[0]]
  return { ...data, pages }
}

function replaceMessage(data: MessagePages | undefined, m: Message): MessagePages | undefined {
  if (!data) return data
  let hit = false
  const pages = data.pages.map((page) =>
    page.map((x) => {
      if (x.id !== m.id) return x
      hit = true
      return m
    }),
  )
  return hit ? { ...data, pages } : data
}

/**
 * applyEvent folds one WebSocket event into the react-query cache. It is a
 * pure function of (cache, event) so it can be unit tested without a socket.
 * Returns true when the event was recognised.
 */
export function applyEvent(qc: QueryClient, e: WsEvent): boolean {
  const now = Date.parse(e.ts) || Date.now()
  switch (e.type) {
    case 'hello': {
      const d = e.data as HelloData
      if (d?.radio) qc.setQueryData<RadioResponse>(qk.radio, (old) => (old ? { ...old, state: d.radio } : { state: d.radio, stats: {} }))
      return true
    }
    case 'radio.status': {
      const st = e.data as RadioState
      qc.setQueryData<RadioResponse>(qk.radio, (old) => (old ? { ...old, state: st } : { state: st, stats: {} }))
      return true
    }
    case 'radio.info': {
      const d = e.data as Pick<RadioState, 'device' | 'self'>
      qc.setQueryData<RadioResponse>(qk.radio, (old) => mergeRadioState(old, { device: d.device ?? old?.state.device, self: d.self ?? old?.state.self }))
      return true
    }
    case 'radio.stats': {
      const s = e.data as RadioSample
      qc.setQueryData<RadioResponse>(qk.radio, (old) => (old && s.data ? { ...old, stats: s.data } : old))
      qc.setQueriesData<RadioSample[]>({ queryKey: qk.samplesAll, exact: false }, (old) =>
        Array.isArray(old) ? [...old, s] : old,
      )
      return true
    }
    case 'contact.upserted': {
      const c = e.data as Contact
      if (!c?.public_key) return false
      qc.setQueryData<Contact>(qk.contact(c.public_key), c)
      let missing = false
      for (const [key, list] of qc.getQueriesData<Contact[]>({ queryKey: qk.contactsAll })) {
        if (!Array.isArray(list)) continue
        if (list.some((x) => x.public_key === c.public_key)) qc.setQueryData<Contact[]>(key, upsertContactInList(list, c))
        else missing = true
      }
      if (missing) void qc.invalidateQueries({ queryKey: qk.contactsAll, refetchType: 'active' })
      return true
    }
    case 'contact.deleted': {
      const key = (e.data as { public_key: string }).public_key
      qc.removeQueries({ queryKey: qk.contact(key) })
      qc.setQueriesData<Contact[]>({ queryKey: qk.contactsAll }, (old) =>
        Array.isArray(old) ? old.filter((x) => x.public_key !== key) : old,
      )
      return true
    }
    case 'advert.heard': {
      const d = e.data as AdvertHeardData
      if (!d?.contact) return false
      qc.setQueryData<LiveAdvert[]>(qk.liveAdverts, (old) =>
        prependBounded(old, { ts: now, contact: d.contact, isNew: !!d.new }, LIVE_ADVERTS_MAX),
      )
      if (d.new) void qc.invalidateQueries({ queryKey: qk.stats, refetchType: 'active' })
      return true
    }
    case 'channel.upserted': {
      const ch = e.data as Channel
      qc.setQueryData<Channel[]>(qk.channels, (old) => {
        if (!old) return old
        const i = old.findIndex((x) => x.id === ch.id)
        if (i < 0) return [...old, ch]
        const next = old.slice()
        // Keep a revealed secret the list already holds.
        next[i] = { ...ch, secret: ch.secret ?? old[i].secret }
        return next
      })
      return true
    }
    case 'channel.deleted': {
      const id = (e.data as { id: number }).id
      qc.setQueryData<Channel[]>(qk.channels, (old) => old?.filter((x) => x.id !== id))
      return true
    }
    case 'message.new': {
      const m = e.data as Message
      qc.setQueryData<MessagePages>(qk.messages(m.kind, m.conversation), (old) => insertMessage(old, m))
      void qc.invalidateQueries({ queryKey: qk.conversations, refetchType: 'active' })
      return true
    }
    case 'message.updated': {
      const m = e.data as Message
      qc.setQueryData<MessagePages>(qk.messages(m.kind, m.conversation), (old) => replaceMessage(old, m))
      return true
    }
    case 'packet.rx': {
      const p = e.data as PacketEvent
      qc.setQueryData<PacketEvent[]>(qk.liveFeed, (old) => prependBounded(old, p, LIVE_FEED_MAX))
      return true
    }
    case 'trace.result': {
      // Two shapes share this event: the API TraceResult (has id) and the raw
      // radio trace push. Only the former is persisted.
      const d = e.data as { id?: number }
      if (typeof d?.id === 'number' && d.id > 0) {
        void qc.invalidateQueries({ queryKey: qk.traces })
        // A trace adds link samples, and an answered one counts as a reply.
        void qc.invalidateQueries({ queryKey: ['contacts', 'links'] })
        void qc.invalidateQueries({ queryKey: ['contacts', 'route-segments'] })
        void qc.invalidateQueries({ queryKey: ['contacts', 'reachability'] })
      }
      return true
    }
    case 'path.discovered': {
      const r = e.data as PathResult
      qc.setQueryData<PathResult>(qk.pathResult(r.public_key), r)
      void qc.invalidateQueries({ queryKey: qk.contact(r.public_key) })
      void qc.invalidateQueries({ queryKey: ['contacts', 'route-history', r.public_key] })
      return true
    }
    case 'status.result': {
      const d = e.data as StatusResultData
      qc.setQueryData(qk.repeaterStatus(d.public_key), d.status)
      void qc.invalidateQueries({ queryKey: qk.contactHistory(d.public_key, 'status') })
      void qc.invalidateQueries({ queryKey: qk.contactReachability(d.public_key) })
      return true
    }
    case 'telemetry.result': {
      const d = e.data as TelemetryResultData
      qc.setQueryData(qk.repeaterTelemetry(d.public_key), d.values)
      void qc.invalidateQueries({ queryKey: qk.contactReachability(d.public_key) })
      return true
    }
    case 'neighbours.result': {
      const d = e.data as { public_key?: string }
      if (!d?.public_key) return false
      // A fresh snapshot: new neighbour table, new link samples, and a reply.
      void qc.invalidateQueries({ queryKey: qk.storedNeighbours(d.public_key) })
      void qc.invalidateQueries({ queryKey: qk.contactReachability(d.public_key) })
      void qc.invalidateQueries({ queryKey: ['contacts', 'links', d.public_key] })
      void qc.invalidateQueries({ queryKey: ['contacts', 'route-segments', d.public_key] })
      return true
    }
    case 'node.request': {
      // Any request to a node, answered or not, changes its attempts and last reply.
      const d = e.data as NodeRequestEventData
      if (!d?.public_key) return false
      void qc.invalidateQueries({ queryKey: qk.contactReachability(d.public_key) })
      void qc.invalidateQueries({ queryKey: qk.radioTx })
      // A path request can change the stored route and who is reached through whom.
      void qc.invalidateQueries({ queryKey: ['contacts', 'route-history', d.public_key] })
      return true
    }
    case 'marker.created':
    case 'marker.updated':
    case 'marker.deleted': {
      const d = e.data as { public_key?: string }
      if (!d?.public_key) return false
      void qc.invalidateQueries({ queryKey: qk.contactMarkers(d.public_key) })
      return true
    }
    case 'repeater.cli': {
      const d = e.data as RepeaterCliEventData
      qc.setQueryData<CliLogEntry[]>(qk.cliLog(d.public_key), (old) => {
        const next = [...(old ?? []), { ts: now, command: d.command, reply: d.reply, source: 'ws' as const }]
        return next.length > CLI_LOG_MAX ? next.slice(next.length - CLI_LOG_MAX) : next
      })
      return true
    }
    case 'diag.run': {
      const d = e.data as DiagRunEventData
      qc.setQueryData<DiagRun>(qk.diagRun(d.id), (old) => ({
        id: d.id,
        kind: old?.kind ?? d.result?.kind ?? '',
        params: old?.params ?? {},
        user_id: old?.user_id ?? null,
        started_at: old?.started_at ?? now,
        finished_at: d.status === 'running' ? 0 : old?.finished_at || now,
        status: d.status,
        result: d.result,
      }))
      qc.setQueryData<DiagRun[]>(qk.diagRuns, (old) =>
        old?.map((r) => (r.id === d.id ? { ...r, status: d.status, result: d.result } : r)),
      )
      if (d.status !== 'running') {
        void qc.invalidateQueries({ queryKey: qk.diagRuns })
        void qc.invalidateQueries({ queryKey: qk.diagPolicy })
        void qc.invalidateQueries({ queryKey: qk.traces })
      }
      return true
    }
    case 'discover.response': {
      const d = e.data as { node?: { key: string; node_type: number; snr: number }; rx_snr?: number; rx_rssi?: number }
      if (!d?.node) return false
      const entry: DiscoverEntry = {
        key: d.node.key,
        type: typeNameOf(d.node.node_type),
        snr_them: d.node.snr,
        snr_us: d.rx_snr ?? null,
        rssi_us: d.rx_rssi ?? null,
      }
      qc.setQueryData<DiscoverEntry[]>(qk.liveDiscover, (old) => prependBounded(old, entry, 100))
      return true
    }
    case 'log': {
      const d = e.data as LogEventData
      qc.setQueryData<LiveLogLine[]>(qk.liveLog, (old) => prependBounded(old, { ts: now, level: d.level, msg: d.msg }, LIVE_LOG_MAX))
      return true
    }
  }
  return false
}
