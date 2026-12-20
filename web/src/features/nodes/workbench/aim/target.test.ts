// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { Reachability } from '../../../../api/types'
import type { DirectRow } from '../direct/model'
import { RADIO_SEL, chooseTarget, traceFor } from './target'

const R = 'ab'.repeat(32)
const X = 'cd'.repeat(32)
const Y = 'ef'.repeat(32)
const reach = (o: Partial<Reachability>): Reachability => ({ public_key: R, route: 'direct', hash_size: 1, path: [], hops: 0, ...o }) as Reachability
const row = (key: string, name: string, weakest: number | null, neverHeard = false): DirectRow => ({ key, name, weakest, neverHeard }) as DirectRow

describe('chooseTarget', () => {
  const rows = [row(X, 'Mill Creek RPT', 2), row(Y, 'Quarry Gate RPT', 12)]
  it('takes the neighbour named by the URL, matching a hash prefix too', () => {
    expect(chooseTarget({ sel: Y, rows, direct: true, repeaterKey: R, radioName: 'Mine' })).toMatchObject({ kind: 'peer', key: Y })
    expect(chooseTarget({ sel: Y.slice(0, 2), rows, direct: true, repeaterKey: R, radioName: 'Mine' })).toMatchObject({ kind: 'peer', key: Y })
  })
  it('takes my radio when the URL says so and the repeater is direct', () => {
    expect(chooseTarget({ sel: RADIO_SEL, rows, direct: true, repeaterKey: R, radioName: 'Mine' })).toMatchObject({ kind: 'radio', key: R })
  })
  it('falls back to the first row (the weakest, as the caller sorts them) when the selection is absent or does not exist', () => {
    expect(chooseTarget({ sel: null, rows, direct: true, repeaterKey: R, radioName: 'Mine' })).toMatchObject({ key: X })
    expect(chooseTarget({ sel: '99', rows, direct: true, repeaterKey: R, radioName: 'Mine' })).toMatchObject({ key: X })
  })
  it('skips neighbours that were never heard when others were; uses my radio when there are none and the repeater is direct', () => {
    expect(chooseTarget({ sel: null, rows: [row(X, 'a', null, true), row(Y, 'b', 5)], direct: true, repeaterKey: R, radioName: 'Mine' })).toMatchObject({ key: Y })
    expect(chooseTarget({ sel: null, rows: [], direct: true, repeaterKey: R, radioName: 'Mine' })).toMatchObject({ kind: 'radio' })
    expect(chooseTarget({ sel: null, rows: [], direct: false, repeaterKey: R, radioName: 'Mine' })).toBeNull()
    expect(chooseTarget({ sel: RADIO_SEL, rows: [], direct: false, repeaterKey: R, radioName: 'Mine' })).toBeNull()
  })
})

describe('traceFor', () => {
  const peer = { kind: 'peer' as const, key: X, name: 'x' }
  it('a 3-byte path hash is traced with 4-byte hashes', () => {
    expect(traceFor(peer, reach({ hash_size: 3 }))).toEqual({ ok: true, relays: 0, req: { hops: ['abababab', 'cdcdcdcd', 'abababab'], hash_size: 4, target: X, via: [] } })
    expect(traceFor({ kind: 'radio', key: R, name: 'me' }, reach({ hash_size: 3 }))).toMatchObject({ ok: true, req: { hops: ['abababab'], hash_size: 4 } })
  })
  it('a neighbour of a direct repeater: [R, X, R] with the neighbour as target and no relays', () => {
    expect(traceFor(peer, reach({}))).toEqual({ ok: true, relays: 0, req: { hops: ['ab', 'cd', 'ab'], hash_size: 1, target: X, via: [] } })
  })
  it('a neighbour of a remote repeater goes through the relays and back', () => {
    const r = reach({ route: 'remote', hops: 2, path: [{ hash: '11', by: 'unique' }, { hash: '22', by: 'unique' }] })
    expect(traceFor(peer, r)).toEqual({ ok: true, relays: 2, req: { hops: ['11', '22', 'ab', 'cd', 'ab', '22', '11'], hash_size: 1, target: X, via: ['11', '22'] } })
  })
  it('uses the hash size of the route', () => {
    expect(traceFor(peer, reach({ hash_size: 2 }))).toMatchObject({ req: { hops: ['abab', 'cdcd', 'abab'], hash_size: 2 } })
  })
  it('my radio to a direct repeater: [R] aimed at the repeater', () => {
    expect(traceFor({ kind: 'radio', key: R, name: 'm' }, reach({}))).toEqual({ ok: true, relays: 0, req: { hops: ['ab'], hash_size: 1, target: R } })
  })
  it('refuses, with a reason, what it cannot measure', () => {
    expect(traceFor({ kind: 'radio', key: R, name: 'm' }, reach({ route: 'remote', hops: 1, path: [{ hash: '11', by: 'unique' }] }))).toMatchObject({ ok: false, problem: expect.stringMatching(/relays/i) })
    expect(traceFor(peer, reach({ route: 'unknown' }))).toMatchObject({ ok: false })
    expect(traceFor(peer, reach({ route: 'remote', hops: 2, path: [{ hash: '11', by: 'unique' }] }))).toMatchObject({ ok: false })
    expect(traceFor(peer, null)).toMatchObject({ ok: false })
  })
})
