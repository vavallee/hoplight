// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { PathHop } from '../../../api/types'
import { traceHashSize, traceRelayHash } from './traceHash'

const KEY = 'ab12cd34ef56a7b8c9d0e1f2a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6'

describe('traceHashSize', () => {
  it('keeps the sizes a trace can carry', () => {
    expect([1, 2, 4, 8].map(traceHashSize)).toEqual([1, 2, 4, 8])
  })
  it('rounds the 3-byte path hash up to 4, which a trace can carry', () => {
    expect(traceHashSize(3)).toBe(4)
  })
  it('treats a missing or zero size as 1', () => {
    expect(traceHashSize(0)).toBe(1)
    expect(traceHashSize(Number.NaN)).toBe(1)
  })
  it('caps at 8', () => {
    expect(traceHashSize(9)).toBe(8)
  })
})

describe('traceRelayHash', () => {
  const hop = (over: Partial<PathHop>): PathHop => ({ hash: 'ab12cd', by: 'unique', ...over })
  it('cuts the hash from the full key when the relay is known', () => {
    expect(traceRelayHash(hop({ key: KEY }), 4)).toBe('ab12cd34')
  })
  it('keeps the stored hash when it is already the trace size', () => {
    expect(traceRelayHash(hop({ hash: 'ab12cd34' }), 4)).toBe('ab12cd34')
  })
  it('has no answer when the key is unknown and the stored hash is another size', () => {
    expect(traceRelayHash(hop({}), 4)).toBeNull()
  })
  it('has no answer for an empty hash', () => {
    expect(traceRelayHash(hop({ hash: '' }), 1)).toBeNull()
  })
})
