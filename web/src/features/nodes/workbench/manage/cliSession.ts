// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { api, ApiError } from '../../../../api/client'
import type { Contact } from '../../../../api/types'
import { loadSession, markSession, needsAutoLogin, saveLogin } from './session'

/** How long and how often to wait when the server says this account has used its transmit allowance. Tests set waitMs small. */
export const allowanceRetry = { waitMs: 5000, tries: 14 }

const isAllowanceError = (e: unknown): boolean => e instanceof ApiError && e.status === 400 && /too many transmissions/i.test(e.message)

/**
 * The server allows each user 20 transmissions a minute and queues at most 20 s of them (GET /radio/tx).
 * A settings read or apply sends more than that in one go, so when a request is refused for that reason
 * it waits and sends the same request again, saying so, instead of failing half way.
 */
export async function withAllowance<T>(fn: () => Promise<T>, onPhase?: (text: string) => void): Promise<T> {
  for (let n = 0; ; n++) {
    try {
      return await fn()
    } catch (e) {
      if (!isAllowanceError(e) || n >= allowanceRetry.tries) throw e
      onPhase?.(`Waiting for the transmit allowance, sending again in ${Math.max(1, Math.round(allowanceRetry.waitMs / 1000))} s (try ${n + 1} of ${allowanceRetry.tries})`)
      await new Promise((r) => setTimeout(r, allowanceRetry.waitMs))
    }
  }
}

/** One login at a time per repeater, however many panels ask. */
const logins = new Map<string, Promise<void>>()

export class SessionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SessionError'
  }
}

/**
 * Before a request that needs a login: log in with the saved password when one is
 * saved and no session is on record. A rejected login is recorded as such and is
 * never retried until the operator logs in (needsAutoLogin is false for it), so a
 * wrong saved password cannot loop.
 */
export function ensureSession(contact: Pick<Contact, 'public_key' | 'has_saved_password'>, onPhase?: (text: string) => void): Promise<void> {
  const key = contact.public_key
  const rec = loadSession(key)
  if (rec?.status === 'rejected') return Promise.reject(new SessionError('The repeater rejected the last login. Log in again before sending commands.'))
  if (!needsAutoLogin(rec, contact.has_saved_password)) return Promise.resolve()
  const running = logins.get(key)
  if (running) return running
  onPhase?.('Logging in with the saved password')
  const p = withAllowance(() => api.repeaterLogin(key, { password: '', use_saved: true, save: false }), onPhase)
    .then((r) => {
      saveLogin(key, r)
      if (!r.ok) throw new SessionError('The repeater rejected the saved password. Log in again to continue.')
    })
    .finally(() => logins.delete(key))
  logins.set(key, p)
  return p
}

/** Send one CLI command: auto login first when needed, and note a lost session when the repeater does not answer. */
export async function cliCall(contact: Pick<Contact, 'public_key' | 'has_saved_password'>, command: string, onPhase?: (text: string) => void): Promise<string> {
  await ensureSession(contact, onPhase)
  onPhase?.(`Sending "${command}"`)
  try {
    return (await withAllowance(() => api.repeaterCli(contact.public_key, command), onPhase)).reply
  } catch (e) {
    if (e instanceof ApiError && e.code === 'no_response' && loadSession(contact.public_key)?.status === 'active') markSession(contact.public_key, 'unanswered')
    throw e
  }
}

/**
 * Any request to a repeater from a button: auto login with the saved password
 * first (unless `login` is false), then the request, waiting out the transmit
 * allowance instead of failing with "too many transmissions". `onPhase`
 * receives what it is waiting for.
 */
export async function requestCall<T>(contact: Pick<Contact, 'public_key' | 'has_saved_password'>, send: () => Promise<T>, o: { onPhase?: (text: string) => void; login?: boolean } = {}): Promise<T> {
  if (o.login !== false) await ensureSession(contact, o.onPhase)
  return withAllowance(send, o.onPhase)
}
