// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { Message, MessagePath } from '../../api/types'
import { pathSummary, splitMentions } from './paths'

const path = (...names: string[]): MessagePath => ({ received_at: 0, snr: null, rssi: null, hops: names.map((name) => ({ hash: 'aa', name, by: 'unique' })) })
const msg = (over: Partial<Message>) => ({ direction: 'in', path_len: null, ...over }) as Message

describe('pathSummary', () => {
  it('describes the shortest copy and counts the rest', () => {
    expect(pathSummary(msg({ paths: [path('A', 'B'), path('C')] }))).toBe('1 hop · via C · 2 paths')
  })
  it('lists the repeaters of our own message once each', () => {
    expect(pathSummary(msg({ direction: 'out', paths: [path('A'), path('A', 'B')] }))).toBe('repeated by A, B')
  })
  it('falls back to the hop count', () => {
    expect(pathSummary(msg({ path_len: 3 }))).toBe('3 hops · relays not captured')
    expect(pathSummary(msg({ path_len: 0 }))).toBe('direct')
    expect(pathSummary(msg({}))).toBe('')
  })
})

describe('splitMentions', () => {
  it('separates mentions from text', () => {
    expect(splitMentions('@[Ann B] hi')).toEqual([{ mention: 'Ann B' }, { text: ' hi' }])
    expect(splitMentions('plain @ [x]')).toEqual([{ text: 'plain @ [x]' }])
  })
})
