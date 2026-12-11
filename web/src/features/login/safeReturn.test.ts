// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { safeReturn } from './LoginPage'

describe('safeReturn', () => {
  it('keeps a same-site path', () => {
    expect(safeReturn('/nodes?type=2')).toBe('/nodes?type=2')
  })
  it('rejects anything a browser could read as another host', () => {
    for (const p of [null, '', 'nodes', '//evil.example', '/\\evil.example', '/\t/evil.example', '/\n/evil.example', 'https://evil.example']) {
      expect(safeReturn(p)).toBe('/')
    }
  })
})
