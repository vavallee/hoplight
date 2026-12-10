// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { composerLimit, MAX_TEXT_LEN, truncateUtf8, utf8ByteLength } from './bytes'

describe('composer byte counting', () => {
  it('counts UTF-8 bytes, not UTF-16 code units', () => {
    expect(utf8ByteLength('hello')).toBe(5)
    expect(utf8ByteLength('é')).toBe(2)
    expect(utf8ByteLength('€')).toBe(3)
    expect(utf8ByteLength('📡')).toBe(4) // surrogate pair: length 2 in JS
    expect('📡'.length).toBe(2)
    expect(utf8ByteLength('')).toBe(0)
  })

  it('gives DMs the full 160 bytes', () => {
    expect(composerLimit('dm')).toBe(MAX_TEXT_LEN)
    expect(composerLimit('dm', 'a very long node name')).toBe(160)
  })

  it('subtracts the node name and ": " for channel messages', () => {
    expect(composerLimit('channel', 'Base')).toBe(160 - 4 - 2)
    expect(composerLimit('channel', 'Zürich')).toBe(160 - 7 - 2) // ü is 2 bytes
    expect(composerLimit('channel', '')).toBe(158)
    expect(composerLimit('channel', 'x'.repeat(200))).toBe(0)
  })

  it('truncates without splitting a code point', () => {
    expect(truncateUtf8('ab€', 4)).toBe('ab')
    expect(truncateUtf8('ab€', 5)).toBe('ab€')
    expect(truncateUtf8('📡📡', 5)).toBe('📡')
  })
})
