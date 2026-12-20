// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { beforeEach, describe, expect, it } from 'vitest'
import type { LoginResult } from '../../../../api/types'
import { clearSession, describeSession, loadSession, markSession, needsAutoLogin, saveLogin, type SessionRecord } from './session'

const K = 'a1'.repeat(32)
const T0 = 1_800_000_000_000
const ok: LoginResult = { ok: true, admin: true, role: 'admin', permissions: 3, server_time: T0 / 1000 - 5400, firmware_level: 9 }

beforeEach(() => sessionStorage.clear())

describe('stored session', () => {
  it('survives a reload, per repeater', () => {
    saveLogin(K, ok, T0)
    const rec = loadSession(K)
    expect(rec).toMatchObject({ status: 'active', role: 'admin', admin: true, permissions: 3, firmware_level: 9, ts: T0 })
    expect(loadSession('b2'.repeat(32))).toBeNull()
  })
  it('keeps no password', () => {
    saveLogin(K, ok, T0)
    expect(JSON.stringify(Object.entries(sessionStorage))).not.toMatch(/password/i)
  })
  it('a rejected login is stored as rejected', () => {
    saveLogin(K, { ...ok, ok: false, role: '', admin: false, permissions: 0 }, T0)
    expect(loadSession(K)?.status).toBe('rejected')
  })
  it('marks a session unanswered after a command got no reply', () => {
    saveLogin(K, ok, T0)
    markSession(K, 'unanswered')
    expect(loadSession(K)?.status).toBe('unanswered')
  })
  it('forgets', () => {
    saveLogin(K, ok, T0)
    clearSession(K)
    expect(loadSession(K)).toBeNull()
  })
  it('ignores garbage in storage', () => {
    sessionStorage.setItem(`hoplight.repeaterSession.${K}`, '{not json')
    expect(loadSession(K)).toBeNull()
  })
})

describe('auto login', () => {
  const rec = (status: SessionRecord['status']): SessionRecord => ({ ts: T0, status, role: 'admin', admin: true, permissions: 3, firmware_level: 9, server_time: 0 })
  it('logs in when a password is saved and there is no session', () => expect(needsAutoLogin(null, true)).toBe(true))
  it('does not when no password is saved', () => expect(needsAutoLogin(null, false)).toBe(false))
  it('does not when the session is active', () => expect(needsAutoLogin(rec('active'), true)).toBe(false))
  it('logs in again when the last command got no reply', () => expect(needsAutoLogin(rec('unanswered'), true)).toBe(true))
  it('never after a rejection, until the operator logs in', () => expect(needsAutoLogin(rec('rejected'), true)).toBe(false))
})

describe('describeSession', () => {
  const min = 60_000
  it('active', () => {
    const d = describeSession({ ts: T0 - 12 * min, status: 'active', role: 'admin', admin: true, permissions: 3, firmware_level: 9, server_time: 0 }, T0)
    expect(d.label).toBe('Logged in as admin')
    expect(d.detail).toBe('firmware level 9, logged in 12m ago, not re-checked')
  })
  it('no session', () => expect(describeSession(null, T0).label).toBe('Not logged in'))
  it('rejected', () => {
    const d = describeSession({ ts: T0, status: 'rejected', role: '', admin: false, permissions: 0, firmware_level: 0, server_time: 0 }, T0)
    expect(d.label).toBe('Login rejected')
  })
  it('unanswered', () => {
    const d = describeSession({ ts: T0 - 3_600_000, status: 'unanswered', role: 'admin', admin: true, permissions: 3, firmware_level: 9, server_time: 0 }, T0)
    expect(d.label).toBe('Session may have expired')
    expect(d.detail).toContain('1h ago')
  })
})
