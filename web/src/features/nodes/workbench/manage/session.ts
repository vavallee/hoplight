// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useSyncExternalStore } from 'react'
import type { LoginResult } from '../../../../api/types'
import { relativeTime } from '../../../../lib/format'

/**
 * What the browser remembers of a repeater login, per repeater, in sessionStorage.
 * Never a password. The repeater's own session expires on its own and nothing
 * re-checks it on load, so the record says when the login happened and what the
 * last command did.
 */
export interface SessionRecord {
  ts: number
  /** active: the repeater accepted the login. rejected: it refused. unanswered: a command after an accepted login got no reply. */
  status: 'active' | 'rejected' | 'unanswered'
  role: string
  admin: boolean
  permissions: number
  firmware_level: number
  /** Node clock at login, Unix seconds; 0 when not given. */
  server_time: number
}

const storageKey = (key: string) => `hoplight.repeaterSession.${key}`
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())
const subscribe = (cb: () => void) => {
  listeners.add(cb)
  const onStorage = (e: StorageEvent) => e.storageArea === sessionStorage && cb()
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(cb)
    window.removeEventListener('storage', onStorage)
  }
}

export function loadSession(key: string): SessionRecord | null {
  try {
    const raw = sessionStorage.getItem(storageKey(key))
    if (!raw) return null
    const r = JSON.parse(raw) as Partial<SessionRecord>
    if (typeof r.ts !== 'number' || (r.status !== 'active' && r.status !== 'rejected' && r.status !== 'unanswered')) return null
    return { ts: r.ts, status: r.status, role: String(r.role ?? ''), admin: !!r.admin, permissions: Number(r.permissions ?? 0), firmware_level: Number(r.firmware_level ?? 0), server_time: Number(r.server_time ?? 0) }
  } catch {
    return null
  }
}

function write(key: string, rec: SessionRecord) {
  try {
    sessionStorage.setItem(storageKey(key), JSON.stringify(rec))
  } catch {
    // storage full or blocked: the session then lives only until the page is closed
  }
  emit()
}

export function saveLogin(key: string, r: LoginResult, now = Date.now()) {
  write(key, { ts: now, status: r.ok ? 'active' : 'rejected', role: r.ok ? r.role : '', admin: r.ok && r.admin, permissions: r.ok ? r.permissions : 0, firmware_level: r.ok ? r.firmware_level : 0, server_time: r.ok ? r.server_time : 0 })
}

export function markSession(key: string, status: SessionRecord['status']) {
  const rec = loadSession(key)
  if (rec) write(key, { ...rec, status })
}

export function clearSession(key: string) {
  try {
    sessionStorage.removeItem(storageKey(key))
  } catch {
    // ignore
  }
  emit()
}

/** Whether to log in with the saved password before the next request: never after a rejection. */
export function needsAutoLogin(rec: SessionRecord | null, hasSavedPassword: boolean): boolean {
  if (!hasSavedPassword) return false
  return rec === null || rec.status === 'unanswered'
}

export function describeSession(rec: SessionRecord | null, now: number): { label: string; detail: string; tone: 'ok' | 'warn' | 'none' } {
  if (!rec) return { label: 'Not logged in', detail: 'Log in to read status, settings and the access list', tone: 'none' }
  const ago = relativeTime(rec.ts, now)
  if (rec.status === 'rejected') return { label: 'Login rejected', detail: `the repeater refused the password, ${ago}`, tone: 'warn' }
  if (rec.status === 'unanswered') return { label: 'Session may have expired', detail: `logged in ${ago}; the last command got no reply`, tone: 'warn' }
  return { label: `Logged in as ${rec.role || 'unknown role'}`, detail: `firmware level ${rec.firmware_level}, logged in ${ago}, not re-checked`, tone: 'ok' }
}

export function useStoredSession(key: string): SessionRecord | null {
  const raw = useSyncExternalStore(
    subscribe,
    () => {
      try {
        return sessionStorage.getItem(storageKey(key))
      } catch {
        return null
      }
    },
    () => null,
  )
  return raw === null ? null : loadSession(key)
}
