// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, ApiError, buildQuery, loginUrl, request, setCsrfToken, setUnauthorizedHandler } from './client'

type FetchArgs = [string, RequestInit]

function mockFetch(status = 200, body: unknown = { ok: true }) {
  const fn = vi.fn(async (..._args: FetchArgs) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))
  vi.stubGlobal('fetch', fn)
  return fn
}

function headersOf(fn: ReturnType<typeof mockFetch>, call = 0): Record<string, string> {
  return (fn.mock.calls[call][1].headers ?? {}) as Record<string, string>
}

describe('api client', () => {
  beforeEach(() => setCsrfToken('tok-123'))
  afterEach(() => {
    vi.unstubAllGlobals()
    setCsrfToken(undefined)
    setUnauthorizedHandler(null)
  })

  it.each(['POST', 'PUT', 'PATCH', 'DELETE'] as const)('sends X-CSRF-Token on %s', async (method) => {
    const f = mockFetch()
    await request('/api/v1/x', { method, body: method === 'DELETE' ? undefined : { a: 1 } })
    expect(headersOf(f)['X-CSRF-Token']).toBe('tok-123')
    expect(f.mock.calls[0][1].credentials).toBe('same-origin')
    expect(f.mock.calls[0][1].method).toBe(method)
  })

  it('does not send the CSRF token on GET', async () => {
    const f = mockFetch(200, [])
    await api.contacts()
    expect(headersOf(f)['X-CSRF-Token']).toBeUndefined()
    expect(f.mock.calls[0][1].credentials).toBe('same-origin')
  })

  it('omits the header when no token is known (token auth / logged out)', async () => {
    setCsrfToken(undefined)
    const f = mockFetch()
    await api.sendAdvert(true)
    expect(headersOf(f)['X-CSRF-Token']).toBeUndefined()
  })

  it('serialises JSON bodies with a content type', async () => {
    const f = mockFetch(202, { id: 1 })
    await api.sendDM('ab'.repeat(32), 'hi')
    expect(headersOf(f)['Content-Type']).toBe('application/json')
    expect(JSON.parse(f.mock.calls[0][1].body as string)).toEqual({ public_key: 'ab'.repeat(32), text: 'hi' })
  })

  it('calls the unauthorized handler on 401 and throws ApiError', async () => {
    mockFetch(401, { error: 'authentication required' })
    const onUnauth = vi.fn()
    setUnauthorizedHandler(onUnauth)
    await expect(api.me()).rejects.toMatchObject({ status: 401, message: 'authentication required' })
    expect(onUnauth).toHaveBeenCalledOnce()
  })

  it('does not redirect on 401 from the login form', async () => {
    mockFetch(401, { error: 'invalid username or password' })
    const onUnauth = vi.fn()
    setUnauthorizedHandler(onUnauth)
    await expect(api.login('a', 'b')).rejects.toBeInstanceOf(ApiError)
    expect(onUnauth).not.toHaveBeenCalled()
  })

  it('maps the error body including code', async () => {
    mockFetch(504, { error: 'no response from node', code: 'no_response' })
    const err = await api.repeaterStatus('ab'.repeat(32)).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect((err as ApiError).status).toBe(504)
    expect((err as ApiError).code).toBe('no_response')
  })

  it('handles 204 with no body', async () => {
    mockFetch(204, null)
    await expect(api.markAllRead()).resolves.toBeUndefined()
  })

  it('builds query strings, dropping empty values', () => {
    expect(buildQuery({ a: 1, b: undefined, c: '', d: true, e: [1, 2] })).toBe('?a=1&d=1&e=1%2C2')
    expect(buildQuery({})).toBe('')
  })

  it('builds safe login return URLs', () => {
    expect(loginUrl('/nodes?type=2')).toBe('/login?return=%2Fnodes%3Ftype%3D2')
    expect(loginUrl('//evil.example')).toBe('/login')
    expect(loginUrl('/')).toBe('/login')
  })
})
