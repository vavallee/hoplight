// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { DiagRun, StatusSnapshot } from '../../../api/types'

export interface RunFigures {
  /** Trace replies and the median SNR at each hop, per test (A and B of a link test). */
  traces: { test: string; ok: number; attempts: number; medianSnr: number[] }[]
  /** Noise floor (dBm) reported by the repeater before and after the run. */
  noise: { before: number | null; after: number | null }
  /** Neighbour prefixes that appeared or disappeared from its neighbour table during the run. */
  gained: string[]
  lost: string[]
  snrChanged: number
}

function noiseOf(s: StatusSnapshot | undefined): number | null {
  if (!s || 'error' in s) return null
  return typeof s.noise_floor === 'number' && s.noise_floor !== 0 ? s.noise_floor : null
}

/** The before and after figures of a stored run, whatever part of it is there yet. */
export function runFigures(run: DiagRun): RunFigures {
  const r = run.result
  return {
    traces: (r?.summary ?? []).map((s) => ({ test: s.test, ok: s.successes, attempts: s.attempts, medianSnr: (s.hop_stats ?? []).map((h) => h.median) })),
    noise: { before: noiseOf(r?.status_before), after: noiseOf(r?.status_after) },
    gained: r?.neighbors_change?.added ?? [],
    lost: r?.neighbors_change?.removed ?? [],
    snrChanged: r?.neighbors_change?.snr_changed?.length ?? 0,
  }
}
