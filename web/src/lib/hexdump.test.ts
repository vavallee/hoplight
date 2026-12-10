// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { cleanHex, hexDump, hexToBytes, isValidHex } from './hexdump'

describe('hex dump formatter', () => {
  it('formats offsets, bytes and an ASCII gutter', () => {
    const hex = Array.from('HopLight mesh!!\x01\x02', (c) => c.charCodeAt(0).toString(16).padStart(2, '0')).join('')
    const rows = hexDump(hex)
    expect(rows).toHaveLength(2)
    expect(rows[0].offset).toBe('0000')
    expect(rows[0].bytes).toHaveLength(16)
    expect(rows[0].hex.startsWith('48 6f 70 4c')).toBe(true)
    expect(rows[0].ascii).toBe('HopLight mesh!!.')
    expect(rows[1].offset).toBe('0010')
    expect(rows[1].bytes).toEqual(['02'])
    expect(rows[1].ascii).toBe('.')
  })

  it('pads a short last row so columns line up', () => {
    const rows = hexDump('0102', 4)
    expect(rows[0].hex).toBe('01 02' + '   '.repeat(2))
    expect(rows[0].hex.length).toBe(4 * 3 - 1)
  })

  it('supports other widths and hex offsets', () => {
    const rows = hexDump('00'.repeat(40), 8)
    expect(rows.map((r) => r.offset)).toEqual(['0000', '0008', '0010', '0018', '0020'])
  })

  it('cleans pasted input', () => {
    expect(cleanHex('0x11 22:33-44,55\n66')).toBe('112233445566')
    expect(hexToBytes('ff 00')).toEqual([255, 0])
    expect(isValidHex('AB cd')).toBe(true)
    expect(isValidHex('abc')).toBe(false)
    expect(isValidHex('zz')).toBe(false)
    expect(isValidHex('')).toBe(false)
  })

  it('returns no rows for empty input', () => {
    expect(hexDump('')).toEqual([])
  })
})
