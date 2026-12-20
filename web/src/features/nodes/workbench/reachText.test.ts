// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { Reachability } from '../../../api/types'
import { isStale, reachExplanation, reachHeadline } from './reachText'

const NOW = 1_800_000_000_000
const MIN = 60_000
const H = 3_600_000

function reach(over: Partial<Reachability>): Reachability {
  return {
    public_key: 'a1'.repeat(32),
    state: 'answering',
    since: null,
    last_reply_at: NOW - 2 * MIN,
    last_reply_kind: 'status',
    last_heard_at: NOW - MIN,
    expected_interval_secs: 900,
    reply_window_secs: 1800,
    last_advert_at: null,
    route: 'direct',
    hops: 0,
    route_source: 'out_path',
    out_path_len: 0,
    out_path: '',
    hash_size: 1,
    path: [],
    last_hops: 0,
    path_disagrees: false,
    has_saved_password: false,
    clock_skew_secs: null,
    attempts_since_reply: 0,
    last_attempt_at: null,
    ...over,
  }
}

describe('reachHeadline', () => {
  it('answers each of the four states in words', () => {
    expect(reachHeadline(reach({}), NOW)).toBe('Answering')
    expect(reachHeadline(reach({ state: 'heard_not_answering' }), NOW)).toBe('Heard but not answering')
    expect(reachHeadline(reach({ state: 'never_replied', last_reply_at: null }), NOW)).toBe('Never replied')
  })
  it('puts the age of the silence in the silent headline', () => {
    expect(reachHeadline(reach({ state: 'silent', since: NOW - 52 * H }), NOW)).toBe('Silent since 2d 4h')
    expect(reachHeadline(reach({ state: 'silent', since: null }), NOW)).toBe('Silent')
  })
})

describe('reachExplanation', () => {
  it('names the last reply kind, its age and the poll interval', () => {
    const t = reachExplanation(reach({}), NOW)
    expect(t).toContain('Last reply 2m ago (status)')
    expect(t).toContain('Expected every 15m')
  })
  it('omits the expectation when HopLight does not poll', () => {
    expect(reachExplanation(reach({ expected_interval_secs: null }), NOW)).not.toContain('Expected')
  })
  it('says when it was last heard for a node that does not answer', () => {
    const t = reachExplanation(reach({ state: 'heard_not_answering', last_reply_at: NOW - 3 * H, last_heard_at: NOW - 14 * MIN }), NOW)
    expect(t).toContain('Last reply 3h ago (status)')
    expect(t).toContain('last heard 14m ago')
  })
  it('never invents a reply for a node that never answered', () => {
    const t = reachExplanation(reach({ state: 'never_replied', last_reply_at: null, last_reply_kind: undefined, last_heard_at: null }), NOW)
    expect(t).toContain('No reply to a request has been recorded')
    expect(t).toContain('never heard')
  })
  it('mentions failed attempts when the server reports them', () => {
    expect(reachExplanation(reach({ state: 'silent', since: NOW - H, attempts_since_reply: 3 }), NOW)).toContain('3 requests since')
  })
})

describe('isStale', () => {
  it('is stale once older than the window and when there is no time at all', () => {
    expect(isStale(NOW - 59 * MIN, 3600, NOW)).toBe(false)
    expect(isStale(NOW - 61 * MIN, 3600, NOW)).toBe(true)
    expect(isStale(null, 3600, NOW)).toBe(true)
  })
})
