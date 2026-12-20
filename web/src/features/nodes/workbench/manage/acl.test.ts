// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { decodePermissions } from './acl'

describe('ACL permission byte', () => {
  it('the low two bits are the role', () => {
    expect(decodePermissions(0)).toMatchObject({ role: 'guest', canConfigure: false, canRead: false })
    expect(decodePermissions(1)).toMatchObject({ role: 'read-only', canRead: true, canConfigure: false })
    expect(decodePermissions(2)).toMatchObject({ role: 'read-write', canRead: true, canConfigure: false })
    expect(decodePermissions(3)).toMatchObject({ role: 'admin', canRead: true, canConfigure: true })
  })
  it('writes the role in words with the hex beside it', () => {
    expect(decodePermissions(3).text).toBe('Admin: can read status, change settings and run commands (0x3)')
    expect(decodePermissions(1).text).toBe('Read-only: can read status and telemetry (0x1)')
    expect(decodePermissions(0).text).toBe('Guest: can log in, nothing else (0x0)')
    expect(decodePermissions(2).text).toBe('Read-write: can read and post (0x2)')
  })
  it('names flag bits the role does not cover instead of hiding them', () => {
    const d = decodePermissions(0x07)
    expect(d.role).toBe('admin')
    expect(d.extraFlags).toBe(0x4)
    expect(d.text).toContain('flags 0x4')
    expect(d.text).toContain('(0x7)')
  })
  it('stays inside a byte', () => expect(decodePermissions(0x103).extraFlags).toBe(0))
})
