// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { DiagRun } from '../../../api/types'
import { runFigures } from './runFigures'

const base = { id: 7, status: 'done', user_id: null, started_at: 1000, finished_at: 5000 } as const

describe('runFigures', () => {
  it('reads a link test: trace counts, median SNR per hop, noise floor before and after, neighbours gained and lost', () => {
    const run = {
      ...base,
      kind: 'link_test',
      params: { repeater: 'ab'.repeat(32), target: 'cd', traces_a: 4, traces_b: 4, spacing_secs: 30, discover_wait_secs: 0, skip_cli: false, no_clock_sync: false },
      result: {
        summary: [
          { test: 'A', attempts: 4, successes: 3, hop_stats: [{ index: 0, median: 4.5, min: 3, max: 6, mean: 4.4, n: 3 }] },
          { test: 'B', attempts: 4, successes: 4, hop_stats: [{ index: 0, median: 6, min: 5, max: 7, mean: 6, n: 4 }] },
        ],
        status_before: { noise_floor: -112 },
        status_after: { noise_floor: -110 },
        neighbors_change: { added: ['aa'], removed: ['bb', 'cc'], snr_changed: [{ prefix: 'dd', snr_before: 3, snr_after: 5 }] },
      },
    } as unknown as DiagRun
    expect(runFigures(run)).toEqual({
      traces: [
        { test: 'A', ok: 3, attempts: 4, medianSnr: [4.5] },
        { test: 'B', ok: 4, attempts: 4, medianSnr: [6] },
      ],
      noise: { before: -112, after: -110 },
      gained: ['aa'],
      lost: ['bb', 'cc'],
      snrChanged: 1,
    })
  })
  it('tolerates a run in progress and a status error', () => {
    const run = { ...base, status: 'running', kind: 'repeat_trace', params: { hops: ['ab'], hash_size: 1, count: 3, spacing_secs: 30 }, result: { status_before: { error: 'timeout' } } } as unknown as DiagRun
    expect(runFigures(run)).toEqual({ traces: [], noise: { before: null, after: null }, gained: [], lost: [], snrChanged: 0 })
    expect(runFigures({ ...run, result: null })).toEqual({ traces: [], noise: { before: null, after: null }, gained: [], lost: [], snrChanged: 0 })
  })
})
