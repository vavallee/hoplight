// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from './client'
import { qk } from './queryKeys'

describe('diagRunsFor', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('asks the server to filter by repeater', async () => {
    const f = vi.fn(async (..._a: [string, RequestInit]) => new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } }))
    vi.stubGlobal('fetch', f)
    await api.diagRunsFor('ab'.repeat(32), 20)
    expect(f.mock.calls[0][0]).toBe(`/api/v1/diag/runs?repeater=${'ab'.repeat(32)}&limit=20`)
  })
  it('has a query key under the run list key, so a finished run refreshes it', () => {
    expect(qk.diagRunsFor('ab').slice(0, qk.diagRuns.length)).toEqual([...qk.diagRuns])
  })
})
