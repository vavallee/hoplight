// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { DiagRun } from '../../api/types'
import { hopSnrLabel, isHex, isLinkTestParams, isRepeatTraceParams, kindLabel, runDurationMs, truncateHops, validateHops } from './shared'

describe('validateHops', () => {
  it('needs at least one hop', () => {
    expect(validateHops([], 1)).toMatch(/at least one/)
  })

  it('accepts hops at least as long as the hash size', () => {
    expect(validateHops(['aa', 'bb'], 1)).toBeNull()
    expect(validateHops(['aabbccdd'], 2)).toBeNull()
  })

  it('names the offending hop when it is not hex or has an odd length', () => {
    expect(validateHops(['aa', 'zz'], 1)).toMatch(/Hop 2 \(zz\) is not valid hex/)
    expect(validateHops(['abc'], 1)).toMatch(/Hop 1 \(abc\)/)
  })

  it('refuses hops shorter than the hash size, with the right plural', () => {
    expect(validateHops(['aa'], 2)).toMatch(/shorter than 2 bytes/)
    expect(validateHops(['aa'], 1)).toBeNull()
  })

  it('caps the path at 64 bytes', () => {
    expect(validateHops(Array(64).fill('aa'), 1)).toBeNull()
    expect(validateHops(Array(65).fill('aa'), 1)).toMatch(/at most 64 hops/)
    expect(validateHops(Array(9).fill('aabbccddeeff0011'), 8)).toMatch(/at most 8 hops/)
  })
})

describe('truncateHops', () => {
  it('cuts each hop to the hash size and lower-cases it', () => {
    expect(truncateHops(['AABBCC', 'DDEEFF'], 2)).toEqual(['aabb', 'ddee'])
  })
})

describe('isHex', () => {
  it('accepts either case and the empty string', () => {
    expect(isHex('aF09')).toBe(true)
    expect(isHex('')).toBe(true)
    expect(isHex('g1')).toBe(false)
  })
})

describe('run helpers', () => {
  it('labels known kinds and falls back sensibly', () => {
    expect(kindLabel('link_test')).toBe('Link test')
    expect(kindLabel('repeat_trace')).toBe('Repeated trace')
    expect(kindLabel('custom')).toBe('custom')
    expect(kindLabel('')).toBe('Run')
  })

  it('tells run parameters apart', () => {
    expect(isLinkTestParams({ repeater: 'c0ffee01' })).toBe(true)
    expect(isLinkTestParams({ hops: ['aa'] })).toBe(false)
    expect(isRepeatTraceParams({ hops: ['aa'] })).toBe(true)
    expect(isRepeatTraceParams({ repeater: 'c0ffee01' })).toBe(false)
  })

  it('measures a run up to now while it runs, and to its end otherwise', () => {
    const run = (over: Partial<DiagRun>) => ({ started_at: 1000, finished_at: 0, status: 'running' as const, ...over })
    expect(runDurationMs(run({}), 4000)).toBe(3000)
    expect(runDurationMs(run({ status: 'done', finished_at: 2500 }), 99999)).toBe(1500)
    expect(runDurationMs(run({ status: 'failed' }), 99999)).toBe(0)
    expect(runDurationMs(run({ finished_at: 500 }), 0)).toBe(0)
  })

  it('labels each SNR in a trace, the last one being our own reception', () => {
    const name = (p: string) => p.toUpperCase()
    expect(hopSnrLabel(['aa', 'bb'], 0, name)).toBe('1. AA')
    expect(hopSnrLabel(['aa', 'bb'], 1, name)).toBe('2. BB')
    expect(hopSnrLabel(['aa', 'bb'], 2, name)).toBe('3. You (return)')
  })
})
