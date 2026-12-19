// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { LPPValue } from '../../api/types'
import { decodeOutPath, lppValueText, parseHopsInput } from './nodeUtils'

describe('decodeOutPath', () => {
  it('treats -1 and 0xff as unknown, so messages flood', () => {
    expect(decodeOutPath({ out_path_len: -1, out_path: '' })).toEqual({ known: false, hops: [], hashSize: 1 })
    expect(decodeOutPath({ out_path_len: 0xff, out_path: 'aabb' }).known).toBe(false)
  })

  it('reads one-byte hops', () => {
    expect(decodeOutPath({ out_path_len: 2, out_path: 'aabbcc' })).toEqual({ known: true, hops: ['aa', 'bb'], hashSize: 1 })
  })

  it('reads the hash size from the top two bits', () => {
    expect(decodeOutPath({ out_path_len: 0x42, out_path: 'aabbccdd' })).toEqual({ known: true, hops: ['aabb', 'ccdd'], hashSize: 2 })
    expect(decodeOutPath({ out_path_len: 0x81, out_path: 'aabbcc' }).hashSize).toBe(3)
  })

  it('is a known direct route when the hop count is zero', () => {
    expect(decodeOutPath({ out_path_len: 0, out_path: '' })).toEqual({ known: true, hops: [], hashSize: 1 })
  })
})

describe('parseHopsInput', () => {
  it('accepts commas, spaces and arrows, in any case', () => {
    expect(parseHopsInput('A1, b2 C3>d4→e5').hops).toEqual(['a1', 'b2', 'c3', 'd4', 'e5'])
    expect(parseHopsInput('A1, b2').error).toBeUndefined()
  })

  it('needs at least one hop', () => {
    expect(parseHopsInput('  ').error).toMatch(/at least one/)
  })

  it.each(['zz', 'abc', 'a', 'aabbccdd'])('rejects the prefix %j', (h) => {
    expect(parseHopsInput(h).error).toContain(`"${h}"`)
  })

  it('needs every hop to be the same size', () => {
    expect(parseHopsInput('aa bbcc').error).toMatch(/same prefix size/)
  })

  it('refuses a path over 64 bytes', () => {
    const hops = Array.from({ length: 22 }, () => 'aabbcc').join(' ')
    expect(parseHopsInput(hops).error).toMatch(/64 bytes/)
    expect(parseHopsInput(Array.from({ length: 21 }, () => 'aabbcc').join(' ')).error).toBeUndefined()
  })
})

describe('lppValueText', () => {
  const v = (value: unknown, unit?: string): LPPValue => ({ channel: 1, type: 103, name: 't', value, unit })

  it('shows integers whole and fractions to two places, with the unit', () => {
    expect(lppValueText(v(21, '°C'))).toBe('21 °C')
    expect(lppValueText(v(21.456, '°C'))).toBe('21.46 °C')
    expect(lppValueText(v(3))).toBe('3')
  })

  it('shows strings and booleans', () => {
    expect(lppValueText(v('on'))).toBe('on')
    expect(lppValueText(v(true))).toBe('true')
  })

  it('flattens multi-field sensors', () => {
    expect(lppValueText(v({ lat: 51.5, lon: -2.25, alt: 10 }))).toBe('lat=51.5000 lon=-2.2500 alt=10')
  })

  it('shows a dash for nothing', () => {
    expect(lppValueText(v(null))).toBe('—')
    expect(lppValueText(v(undefined))).toBe('—')
  })
})
