// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, api } from '../../../../api/client'
import type { LoginResult } from '../../../../api/types'
import { allowanceRetry, cliCall, ensureSession, requestCall } from './cliSession'
import { loadSession, saveLogin } from './session'

const K = 'a1'.repeat(32)
const good: LoginResult = { ok: true, admin: true, role: 'admin', permissions: 3, server_time: 1, firmware_level: 9 }
const bad: LoginResult = { ok: false, admin: false, role: '', permissions: 0, server_time: 0, firmware_level: 0 }
const saved = { public_key: K, has_saved_password: true }
const unsaved = { public_key: K, has_saved_password: false }

beforeEach(() => {
  sessionStorage.clear()
  vi.restoreAllMocks()
})

describe('automatic login with the saved password', () => {
  it('logs in once before the first command, then not again', async () => {
    const login = vi.spyOn(api, 'repeaterLogin').mockResolvedValue(good)
    const cli = vi.spyOn(api, 'repeaterCli').mockResolvedValue({ reply: '> 22' })
    expect(await cliCall(saved, 'get tx')).toBe('> 22')
    await cliCall(saved, 'get radio')
    expect(login).toHaveBeenCalledTimes(1)
    expect(login).toHaveBeenCalledWith(K, { password: '', use_saved: true, save: false })
    expect(cli).toHaveBeenCalledTimes(2)
    expect(loadSession(K)?.status).toBe('active')
  })
  it('two commands at once share one login', async () => {
    const login = vi.spyOn(api, 'repeaterLogin').mockResolvedValue(good)
    await Promise.all([ensureSession(saved), ensureSession(saved)])
    expect(login).toHaveBeenCalledTimes(1)
  })
  it('does not log in when no password is saved', async () => {
    const login = vi.spyOn(api, 'repeaterLogin').mockResolvedValue(good)
    vi.spyOn(api, 'repeaterCli').mockResolvedValue({ reply: 'ok' })
    await cliCall(unsaved, 'ver')
    expect(login).not.toHaveBeenCalled()
  })
  it('a rejected saved password stops the command and is not retried', async () => {
    const login = vi.spyOn(api, 'repeaterLogin').mockResolvedValue(bad)
    const cli = vi.spyOn(api, 'repeaterCli').mockResolvedValue({ reply: 'ok' })
    await expect(cliCall(saved, 'get tx')).rejects.toThrow(/rejected the saved password/)
    await expect(cliCall(saved, 'get tx')).rejects.toThrow(/rejected the last login/)
    await expect(cliCall(saved, 'get tx')).rejects.toThrow(/rejected the last login/)
    expect(login).toHaveBeenCalledTimes(1)
    expect(cli).not.toHaveBeenCalled()
  })
  it('a command with no reply marks the session, and the next command logs in again once', async () => {
    saveLogin(K, good)
    const login = vi.spyOn(api, 'repeaterLogin').mockResolvedValue(good)
    const cli = vi.spyOn(api, 'repeaterCli').mockRejectedValueOnce(new ApiError(504, 'no response', 'no_response')).mockResolvedValue({ reply: '> 22' })
    await expect(cliCall(saved, 'get tx')).rejects.toThrow()
    expect(loadSession(K)?.status).toBe('unanswered')
    await cliCall(saved, 'get tx')
    expect(login).toHaveBeenCalledTimes(1)
    expect(loadSession(K)?.status).toBe('active')
    expect(cli).toHaveBeenCalledTimes(2)
  })
  it('a failed login is a thrown error, not a loop', async () => {
    const login = vi.spyOn(api, 'repeaterLogin').mockRejectedValue(new ApiError(504, 'no response', 'no_response'))
    await expect(cliCall(saved, 'get tx')).rejects.toThrow()
    await expect(cliCall(saved, 'get tx')).rejects.toThrow()
    expect(login).toHaveBeenCalledTimes(2) // once per command the operator sent, never inside one
  })
  it('waits and sends again when the account has used its transmit allowance', async () => {
    const saved = allowanceRetry.waitMs
    allowanceRetry.waitMs = 1
    try {
      const cli = vi
        .spyOn(api, 'repeaterCli')
        .mockRejectedValueOnce(new ApiError(400, 'you have started too many transmissions in the last minute'))
        .mockResolvedValue({ reply: '> 22' })
      const phases: string[] = []
      expect(await cliCall(unsaved, 'get tx', (t) => phases.push(t))).toBe('> 22')
      expect(cli).toHaveBeenCalledTimes(2)
      expect(phases.some((p) => /transmit allowance/.test(p))).toBe(true)
    } finally {
      allowanceRetry.waitMs = saved
    }
  })
  it('gives up after the tries are used and does not retry other 400 errors', async () => {
    const saved = { ...allowanceRetry }
    allowanceRetry.waitMs = 1
    allowanceRetry.tries = 2
    try {
      const cli = vi.spyOn(api, 'repeaterCli').mockRejectedValue(new ApiError(400, 'you have started too many transmissions in the last minute'))
      await expect(cliCall(unsaved, 'get tx')).rejects.toThrow(/too many/)
      expect(cli).toHaveBeenCalledTimes(3)
      cli.mockReset().mockRejectedValue(new ApiError(400, 'command too long'))
      await expect(cliCall(unsaved, 'get tx')).rejects.toThrow(/too long/)
      expect(cli).toHaveBeenCalledTimes(1)
    } finally {
      Object.assign(allowanceRetry, saved)
    }
  })
})

describe('requestCall: any request to the repeater goes through the same login and allowance wait', () => {
  it('logs in with the saved password first, then sends the request', async () => {
    const login = vi.spyOn(api, 'repeaterLogin').mockResolvedValue(good)
    const send = vi.fn().mockResolvedValue('reply')
    expect(await requestCall(saved, send)).toBe('reply')
    expect(login).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledTimes(1)
  })
  it('does not log in when the request does not need a login', async () => {
    const login = vi.spyOn(api, 'repeaterLogin').mockResolvedValue(good)
    await requestCall(saved, () => Promise.resolve(1), { login: false })
    expect(login).not.toHaveBeenCalled()
  })
  it('waits and sends again when the transmit allowance is used up, saying so', async () => {
    const was = allowanceRetry.waitMs
    allowanceRetry.waitMs = 1
    try {
      const send = vi.fn().mockRejectedValueOnce(new ApiError(400, 'you have started too many transmissions in the last minute')).mockResolvedValue('ok')
      const phases: string[] = []
      expect(await requestCall(unsaved, send, { onPhase: (t) => phases.push(t) })).toBe('ok')
      expect(send).toHaveBeenCalledTimes(2)
      expect(phases.some((p) => /transmit allowance/.test(p))).toBe(true)
    } finally {
      allowanceRetry.waitMs = was
    }
  })
  it('an error that is not about the allowance is thrown at once', async () => {
    const send = vi.fn().mockRejectedValue(new ApiError(504, 'no response', 'no_response'))
    await expect(requestCall(unsaved, send)).rejects.toThrow()
    expect(send).toHaveBeenCalledTimes(1)
  })
})
