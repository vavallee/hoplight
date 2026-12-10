// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useQuery } from '@tanstack/react-query'
import { api } from '../../api/client'
import { qk } from '../../api/queryKeys'
import type { DiagRun, DiagRunStatus, LinkTestParams, RepeatTraceParams } from '../../api/types'
import type { BadgeTone } from '../../components/Badge'

export type HashSize = 1 | 2 | 4 | 8
export const HASH_SIZES: HashSize[] = [1, 2, 4, 8]
/** TRACE packets carry at most 64 path bytes. */
export const MAX_PATH_BYTES = 64

export function useDiagPolicy() {
  return useQuery({ queryKey: qk.diagPolicy, queryFn: api.diagPolicy, staleTime: 10_000, refetchInterval: 30_000 })
}

export function isHex(s: string): boolean {
  return /^[0-9a-f]*$/i.test(s)
}

/** Validates a hop list for a given hash size; returns an error or null. */
export function validateHops(hops: string[], hashSize: number): string | null {
  if (hops.length === 0) return 'Add at least one hop.'
  if (hops.length * hashSize > MAX_PATH_BYTES) {
    return `Too many hops: at hash size ${hashSize} a trace carries at most ${Math.floor(MAX_PATH_BYTES / hashSize)} hops.`
  }
  for (let i = 0; i < hops.length; i++) {
    const h = hops[i]
    if (!isHex(h) || h.length % 2 !== 0) return `Hop ${i + 1} (${h}) is not valid hex.`
    if (h.length / 2 < hashSize) return `Hop ${i + 1} (${h}) is shorter than ${hashSize} byte${hashSize > 1 ? 's' : ''}.`
  }
  return null
}

/** Hops as sent to the backend: truncated to the hash size. */
export function truncateHops(hops: string[], hashSize: number): string[] {
  return hops.map((h) => h.toLowerCase().slice(0, hashSize * 2))
}

export const RUN_STATUS_TONE: Record<DiagRunStatus, BadgeTone> = {
  running: 'sky',
  done: 'emerald',
  failed: 'red',
  cancelled: 'amber',
}

export const KIND_LABEL: Record<string, string> = {
  link_test: 'Link test',
  repeat_trace: 'Repeated trace',
}

export function kindLabel(kind: string): string {
  return KIND_LABEL[kind] ?? (kind || 'Run')
}

export function isLinkTestParams(p: DiagRun['params']): p is LinkTestParams {
  return typeof (p as LinkTestParams).repeater === 'string'
}

export function isRepeatTraceParams(p: DiagRun['params']): p is RepeatTraceParams {
  return Array.isArray((p as RepeatTraceParams).hops)
}

/** Label for SNR index i of a trace along `path`: each relay reports the SNR it
 * heard the packet at; the extra final value is our own reception. */
export function hopSnrLabel(path: string[], i: number, label: (p: string) => string): string {
  if (i < path.length) return `${i + 1}. ${label(path[i])}`
  return `${i + 1}. You (return)`
}

export function runDurationMs(run: Pick<DiagRun, 'started_at' | 'finished_at' | 'status'>, now: number): number {
  const end = run.finished_at || (run.status === 'running' ? now : run.started_at)
  return Math.max(0, end - run.started_at)
}
