// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { beforeEach, describe, expect, it } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import { qk } from './queryKeys'
import { applyEvent, LIVE_FEED_MAX, type MessagePages } from './wsCache'
import type { Channel, Contact, DiagRun, Message, PacketEvent, RadioResponse, RadioState, WsEvent } from './types'

const KEY = 'a1'.repeat(32)

function ev<T>(type: string, data: T, seq = 1): WsEvent<T> {
  return { seq, type, ts: '2026-12-10T12:00:00Z', data }
}

function contact(p: Partial<Contact> = {}): Contact {
  return {
    public_key: KEY, name: 'Hilltop', type: 2, type_name: 'repeater', flags: 0, out_path_len: -1, out_path: '', last_advert: 0, lat: null, lon: null,
    lastmod: 0, first_seen: 0, last_seen: 100, on_radio: true, favorite: false, blocked: false, notes: '', last_snr: 1, last_rssi: -90, last_hops: 0,
    has_saved_password: false, ...p,
  }
}

function msg(p: Partial<Message> = {}): Message {
  return {
    id: 10, kind: 'dm', conversation: KEY, direction: 'out', sender_key: '', sender_name: '', text: 'hi', txt_type: 0, sender_timestamp: 0,
    received_at: 0, snr: null, rssi: null, path_len: null, path: '', status: 'sending', attempt: 0, sent_by_user_id: 1, heard_count: 1, ...p,
  }
}

const state = (s: Partial<RadioState>): RadioState => ({ state: 'connected', endpoint: 'tcp://x', since: '', reconnects: 0, ...s })

describe('applyEvent', () => {
  let qc: QueryClient
  beforeEach(() => {
    qc = new QueryClient()
  })

  it('hello and radio.status replace the radio state, keeping stats', () => {
    qc.setQueryData<RadioResponse>(qk.radio, { state: state({ state: 'connecting' }), stats: { core: { battery_mv: 4000, uptime_secs: 1, err_flags: 0, queue_len: 0 } } })
    applyEvent(qc, ev('radio.status', state({ state: 'connected' })))
    const r = qc.getQueryData<RadioResponse>(qk.radio)!
    expect(r.state.state).toBe('connected')
    expect(r.stats.core?.battery_mv).toBe(4000)
    applyEvent(qc, ev('hello', { radio: state({ state: 'syncing' }), version: 'dev' }))
    expect(qc.getQueryData<RadioResponse>(qk.radio)!.state.state).toBe('syncing')
  })

  it('radio.stats updates live stats and appends to sample series', () => {
    qc.setQueryData<RadioResponse>(qk.radio, { state: state({}), stats: {} })
    qc.setQueryData(qk.samples('24h'), [])
    const sample = { ts: 1, noise_floor: -110, last_rssi: null, last_snr: null, tx_air_secs: 1, rx_air_secs: 2, battery_mv: 4100, data: { radio: { noise_floor: -110, last_rssi: -90, last_snr: 3, tx_air_secs: 1, rx_air_secs: 2 } } }
    applyEvent(qc, ev('radio.stats', sample))
    expect(qc.getQueryData<RadioResponse>(qk.radio)!.stats.radio?.noise_floor).toBe(-110)
    expect(qc.getQueryData<unknown[]>(qk.samples('24h'))).toHaveLength(1)
  })

  it('contact.upserted replaces the contact in every list and its detail cache', () => {
    qc.setQueryData(qk.contacts({}), [contact()])
    qc.setQueryData(qk.contacts({ type: 2 }), [contact()])
    applyEvent(qc, ev('contact.upserted', contact({ name: 'Hilltop II', last_snr: 7 })))
    expect(qc.getQueryData<Contact[]>(qk.contacts({}))![0].name).toBe('Hilltop II')
    expect(qc.getQueryData<Contact[]>(qk.contacts({ type: 2 }))![0].last_snr).toBe(7)
    expect(qc.getQueryData<Contact>(qk.contact(KEY))!.name).toBe('Hilltop II')
  })

  it('contact.upserted for an unknown contact invalidates lists', () => {
    qc.setQueryData(qk.contacts({}), [])
    applyEvent(qc, ev('contact.upserted', contact()))
    expect(qc.getQueryState(qk.contacts({}))!.isInvalidated).toBe(true)
  })

  it('contact.deleted removes it from lists', () => {
    qc.setQueryData(qk.contacts({}), [contact(), contact({ public_key: 'b2'.repeat(32) })])
    applyEvent(qc, ev('contact.deleted', { public_key: KEY }))
    expect(qc.getQueryData<Contact[]>(qk.contacts({}))!.map((c) => c.public_key)).toEqual(['b2'.repeat(32)])
  })

  it('message.new prepends into the newest page of the thread once', () => {
    const pages: MessagePages = { pages: [[msg({ id: 5 })], [msg({ id: 1 })]], pageParams: [undefined, 5] }
    qc.setQueryData(qk.messages('dm', KEY), pages)
    applyEvent(qc, ev('message.new', msg({ id: 11 })))
    applyEvent(qc, ev('message.new', msg({ id: 11 }))) // duplicate delivery
    const d = qc.getQueryData<MessagePages>(qk.messages('dm', KEY))!
    expect(d.pages[0].map((m) => m.id)).toEqual([11, 5])
    expect(d.pages[1].map((m) => m.id)).toEqual([1])
  })

  it('message.new marks conversations stale for unread counts', () => {
    qc.setQueryData(qk.conversations, [])
    applyEvent(qc, ev('message.new', msg({ id: 3, kind: 'channel', conversation: '2' })))
    expect(qc.getQueryState(qk.conversations)!.isInvalidated).toBe(true)
  })

  it('message.updated changes delivery status in place', () => {
    qc.setQueryData<MessagePages>(qk.messages('dm', KEY), { pages: [[msg({ id: 10, status: 'sending' })]], pageParams: [undefined] })
    applyEvent(qc, ev('message.updated', msg({ id: 10, status: 'delivered' })))
    expect(qc.getQueryData<MessagePages>(qk.messages('dm', KEY))!.pages[0][0].status).toBe('delivered')
  })

  it('packet.rx keeps a bounded newest-first live feed', () => {
    const pkt = (id: number) => ({ id, received_at: id, snr: 1, rssi: -80, raw: '', hash: 'H', route_type: 1, payload_type: 4, path_len: 0, path: '', src_hash: '', dst_hash: '', decrypted: false, summary: '', message_id: null, duplicate: false, route: 'FLOOD', type: 'ADVERT', hops: [], hash_size: 1 }) as PacketEvent
    for (let i = 1; i <= LIVE_FEED_MAX + 25; i++) applyEvent(qc, ev('packet.rx', pkt(i), i))
    const feed = qc.getQueryData<PacketEvent[]>(qk.liveFeed)!
    expect(feed).toHaveLength(LIVE_FEED_MAX)
    expect(feed[0].id).toBe(LIVE_FEED_MAX + 25)
    expect(feed[feed.length - 1].id).toBe(26)
  })

  it('channel events upsert and delete without dropping a revealed secret', () => {
    const ch = (p: Partial<Channel>): Channel => ({ id: 1, name: '#ops', hash: 1, radio_index: 1, muted: false, flood_scope: '', created_at: 0, public: false, ...p })
    qc.setQueryData(qk.channels, [ch({ secret: 'aa' })])
    applyEvent(qc, ev('channel.upserted', ch({ muted: true })))
    expect(qc.getQueryData<Channel[]>(qk.channels)![0]).toMatchObject({ muted: true, secret: 'aa' })
    applyEvent(qc, ev('channel.upserted', ch({ id: 2, name: '#new' })))
    expect(qc.getQueryData<Channel[]>(qk.channels)).toHaveLength(2)
    applyEvent(qc, ev('channel.deleted', { id: 1 }))
    expect(qc.getQueryData<Channel[]>(qk.channels)!.map((c) => c.id)).toEqual([2])
  })

  it('diag.run streams progress into the run cache and refreshes lists when finished', () => {
    qc.setQueryData<DiagRun>(qk.diagRun(7), { id: 7, kind: 'link_test', params: { repeater: KEY }, status: 'running', result: null, user_id: 1, started_at: 5, finished_at: 0 })
    qc.setQueryData(qk.diagRuns, [])
    applyEvent(qc, ev('diag.run', { id: 7, status: 'running', result: { log: [{ ts: 1, msg: 'trace A (4B) 1/3' }] } }))
    let run = qc.getQueryData<DiagRun>(qk.diagRun(7))!
    expect(run.result?.log?.[0].msg).toBe('trace A (4B) 1/3')
    expect(run.params).toEqual({ repeater: KEY })
    expect(qc.getQueryState(qk.diagRuns)!.isInvalidated).toBe(false)
    applyEvent(qc, ev('diag.run', { id: 7, status: 'done', result: { summary: [] } }))
    run = qc.getQueryData<DiagRun>(qk.diagRun(7))!
    expect(run.status).toBe('done')
    expect(run.finished_at).toBeGreaterThan(0)
    expect(qc.getQueryState(qk.diagRuns)!.isInvalidated).toBe(true)
  })

  it('status, telemetry, path and CLI results land in per-node caches', () => {
    applyEvent(qc, ev('status.result', { public_key: KEY, status: { battery_mv: 4000 } }))
    applyEvent(qc, ev('telemetry.result', { public_key: KEY, values: [{ channel: 1, type: 103, name: 'temperature', value: 20 }] }))
    applyEvent(qc, ev('path.discovered', { public_key: KEY, out_path: ['aa'], in_path: ['bb'], hash_size: 1 }))
    applyEvent(qc, ev('repeater.cli', { public_key: KEY, reply: 'OK' }))
    expect(qc.getQueryData(qk.repeaterStatus(KEY))).toEqual({ battery_mv: 4000 })
    expect(qc.getQueryData<unknown[]>(qk.repeaterTelemetry(KEY))).toHaveLength(1)
    expect(qc.getQueryData(qk.pathResult(KEY))).toMatchObject({ out_path: ['aa'] })
    expect(qc.getQueryData<{ reply: string }[]>(qk.cliLog(KEY))![0].reply).toBe('OK')
  })

  describe('workbench queries', () => {
    const OTHER = 'b2'.repeat(32)
    // Seed a query, mark it fresh, and report whether the event made it stale.
    function staleAfter(queryKey: readonly unknown[], type: string, data: unknown): boolean {
      qc.setQueryData(queryKey, { seeded: true })
      applyEvent(qc, ev(type, data))
      return qc.getQueryState(queryKey)!.isInvalidated
    }

    it.each(['marker.created', 'marker.updated', 'marker.deleted'])('%s invalidates that node\'s markers only', (type) => {
      const data = { id: 1, public_key: KEY, kind: 'antenna', label: 'x' }
      expect(staleAfter(qk.contactMarkers(KEY), type, data)).toBe(true)
      expect(staleAfter(qk.contactMarkers(OTHER), type, data)).toBe(false)
    })

    it('a marker event without a key is not recognised', () => {
      expect(applyEvent(qc, ev('marker.created', {}))).toBe(false)
    })

    it.each([
      ['status.result', { public_key: KEY, status: {} }],
      ['telemetry.result', { public_key: KEY, values: [] }],
      ['neighbours.result', { public_key: KEY, neighbours: [] }],
      ['node.request', { public_key: KEY, kind: 'status', answered: false, at: 1 }],
    ])('%s invalidates that node\'s reachability only', (type, data) => {
      expect(staleAfter(qk.contactReachability(KEY), type, data)).toBe(true)
      expect(staleAfter(qk.contactReachability(OTHER), type, data)).toBe(false)
    })

    it('a neighbour snapshot also refreshes the node\'s neighbours and links', () => {
      expect(staleAfter(qk.storedNeighbours(KEY), 'neighbours.result', { public_key: KEY, neighbours: [] })).toBe(true)
      expect(staleAfter(qk.contactLinks(KEY, '168h'), 'neighbours.result', { public_key: KEY, neighbours: [] })).toBe(true)
      expect(staleAfter(qk.contactLinks(OTHER, '168h'), 'neighbours.result', { public_key: KEY, neighbours: [] })).toBe(false)
    })

    it('a stored trace refreshes links and reachability; an unstored one does not', () => {
      expect(staleAfter(qk.contactLinks(KEY, '168h'), 'trace.result', { id: 5 })).toBe(true)
      expect(staleAfter(qk.contactReachability(KEY), 'trace.result', { id: 5 })).toBe(true)
      expect(staleAfter(qk.contactReachability(OTHER), 'trace.result', { path: ['aa'] })).toBe(false)
    })

    it('a stored trace or a neighbour snapshot refreshes the route segments of that node', () => {
      expect(staleAfter(qk.contactRouteSegments(KEY, '168h'), 'trace.result', { id: 5 })).toBe(true)
      expect(staleAfter(qk.contactRouteSegments(KEY, '168h'), 'neighbours.result', { public_key: KEY, neighbours: [] })).toBe(true)
      expect(staleAfter(qk.contactRouteSegments(OTHER, '168h'), 'neighbours.result', { public_key: KEY, neighbours: [] })).toBe(false)
    })

    it('a new route, a heard path or a node request refreshes route history and reached-through', () => {
      for (const [type, data] of [['path.discovered', { public_key: KEY, ok: true }], ['node.request', { public_key: KEY, kind: 'path', answered: true, at: 1 }]] as const) {
        expect(staleAfter(qk.contactRouteHistory(KEY, '168h'), type, data)).toBe(true)
        expect(staleAfter(qk.contactRouteHistory(OTHER, '168h'), type, data)).toBe(false)
      }
    })

    it('a request refreshes the transmit state', () => {
      expect(staleAfter(qk.radioTx, 'node.request', { public_key: KEY, kind: 'cli', answered: true, at: 1 })).toBe(true)
    })
  })

  it('ignores unknown events', () => {
    expect(applyEvent(qc, ev('something.else', {}))).toBe(false)
  })
})
