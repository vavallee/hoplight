// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

// The paced repeat-trace loop of the aiming view as a pure state machine: no
// timers, no network. `step` takes the current state and one event and returns
// the next state and at most one effect for the caller to carry out. The runner
// (loopRunner.ts) owns the timers and the requests; nothing here can send.

import type { TxState } from '../../../../api/types'

/** The numbers the loop obeys. The screen prints them. */
export const LOOP_LIMITS = {
  /** Most traces one run sends. */
  maxTraces: 100,
  /** Longest one run lasts. */
  maxDurationMs: 10 * 60_000,
  /** Consecutive failed requests (errors, or the server's reading unavailable) after which the run stops. */
  maxRequestErrors: 3,
  /** Consecutive traces that got no reply after which the run stops. */
  maxSilent: 8,
  /** Least time between two traces of the loop, whatever the server's gap is. */
  floorIntervalMs: 5000,
  /** How long to wait before asking the server again when it says busy or has no allowance left. */
  retryMs: 3000,
} as const

export type LoopLimits = { readonly [K in keyof typeof LOOP_LIMITS]: number }

export type StopReason = 'operator' | 'count' | 'duration' | 'left' | 'hidden' | 'errors' | 'silent'

/** What the loop is waiting for, in words the screen can print. */
export type Waiting = 'checking' | 'interval' | 'slot' | 'busy' | 'allowance' | 'reply' | null

export interface LoopState {
  phase: 'idle' | 'running' | 'stopped'
  /** Counts runs, so a late answer from an earlier run cannot be counted in this one. */
  run: number
  startedAt: number | null
  /** Traces this run has sent, and how many came back. */
  sent: number
  answered: number
  /** Consecutive failed requests, and consecutive traces with no reply. */
  errors: number
  silent: number
  /** A trace request is out. At most one ever is. */
  inflight: boolean
  /** A reading of GET /radio/tx is out. At most one ever is. */
  checking: boolean
  lastSentAt: number | null
  /** No trace is sent before this time (Unix ms). */
  notBefore: number
  waiting: Waiting
  stopReason: StopReason | null
}

export type Outcome = 'answered' | 'unanswered' | 'error'

export type LoopEvent =
  | { type: 'start'; now: number }
  | { type: 'check'; now: number }
  | { type: 'txRead'; run: number; now: number; tx: TxState | null }
  | { type: 'result'; run: number; now: number; outcome: Outcome }
  | { type: 'stop'; now: number; reason: StopReason }

/** The one thing the caller does after a step. `send` is only ever returned with `inflight` set in the new state. */
export type LoopEffect = 'fetchTx' | 'send' | null

export const idleLoop = (): LoopState => ({ phase: 'idle', run: 0, startedAt: null, sent: 0, answered: 0, errors: 0, silent: 0, inflight: false, checking: false, lastSentAt: null, notBefore: 0, waiting: null, stopReason: null })

/** Time between two traces: the server's minimum gap, or the loop's own floor when that is larger. */
export function intervalMs(tx: TxState, limits: LoopLimits = LOOP_LIMITS): number {
  return Math.max(tx.min_gap_ms, limits.floorIntervalMs)
}

const stopped = (s: LoopState, reason: StopReason): LoopState => ({ ...s, phase: 'stopped', stopReason: reason, checking: false, waiting: null })

/** A limit that ends the run before anything more is sent; null when none has been reached. */
function limitReached(s: LoopState, now: number, limits: LoopLimits): StopReason | null {
  if (s.sent >= limits.maxTraces) return 'count'
  if (s.startedAt !== null && now - s.startedAt >= limits.maxDurationMs) return 'duration'
  return null
}

export function step(s: LoopState, ev: LoopEvent, limits: LoopLimits = LOOP_LIMITS): { state: LoopState; effect: LoopEffect } {
  const none = (state: LoopState) => ({ state, effect: null as LoopEffect })
  switch (ev.type) {
    case 'start': {
      if (s.phase === 'running') return none(s)
      const base: LoopState = { ...s, phase: 'running', run: s.run + 1, startedAt: ev.now, sent: 0, answered: 0, errors: 0, silent: 0, checking: false, lastSentAt: null, notBefore: ev.now, waiting: 'checking', stopReason: null }
      // A trace of the previous run may still be out: wait for it rather than start another.
      if (base.inflight) return none({ ...base, waiting: 'reply' })
      return { state: { ...base, checking: true }, effect: 'fetchTx' }
    }
    case 'check': {
      if (s.phase !== 'running' || s.inflight || s.checking || ev.now < s.notBefore) return none(s)
      const why = limitReached(s, ev.now, limits)
      if (why) return none(stopped(s, why))
      return { state: { ...s, checking: true, waiting: 'checking' }, effect: 'fetchTx' }
    }
    case 'txRead': {
      if (ev.run !== s.run) return none(s)
      const s1 = { ...s, checking: false }
      if (s1.phase !== 'running' || s1.inflight) return none(s1)
      const why = limitReached(s1, ev.now, limits)
      if (why) return none(stopped(s1, why))
      const tx = ev.tx
      if (tx === null) {
        const errors = s1.errors + 1
        if (errors >= limits.maxRequestErrors) return none(stopped({ ...s1, errors }, 'errors'))
        return none({ ...s1, errors, notBefore: ev.now + limits.retryMs, waiting: 'checking' })
      }
      const gap = intervalMs(tx, limits)
      const wait = (waiting: Waiting, until: number) => none({ ...s1, waiting, notBefore: Math.max(until, ev.now + 1) })
      if (tx.busy) return wait('busy', ev.now + Math.max(limits.retryMs, Math.min(tx.estimated_wait_ms, tx.queue_limit_ms)))
      if (tx.next_allowed_at !== null && tx.next_allowed_at > ev.now) return wait('slot', tx.next_allowed_at)
      if (tx.estimated_wait_ms > 0 || tx.queued > 0) return wait('slot', ev.now + Math.max(tx.estimated_wait_ms, 500))
      if (tx.user_limit_per_minute > 0 && tx.user_used >= tx.user_limit_per_minute) return wait('allowance', ev.now + limits.retryMs)
      if (s1.lastSentAt !== null && ev.now < s1.lastSentAt + gap) return wait('interval', s1.lastSentAt + gap)
      return { state: { ...s1, inflight: true, sent: s1.sent + 1, lastSentAt: ev.now, notBefore: ev.now + gap, waiting: 'reply' }, effect: 'send' }
    }
    case 'result': {
      const s1 = { ...s, inflight: false }
      if (ev.run !== s.run || s1.phase !== 'running') return none(s1)
      const next: LoopState = {
        ...s1,
        answered: s1.answered + (ev.outcome === 'answered' ? 1 : 0),
        errors: ev.outcome === 'error' ? s1.errors + 1 : 0,
        silent: ev.outcome === 'unanswered' ? s1.silent + 1 : ev.outcome === 'answered' ? 0 : s1.silent,
        // The interval counts from the reply, so two sends are never closer than it.
        notBefore: Math.max(s1.notBefore, ev.now + (s1.notBefore - (s1.lastSentAt ?? ev.now))),
        waiting: 'interval',
      }
      if (next.errors >= limits.maxRequestErrors) return none(stopped(next, 'errors'))
      if (next.silent >= limits.maxSilent) return none(stopped(next, 'silent'))
      const why = limitReached(next, ev.now, limits)
      if (why) return none(stopped(next, why))
      return none(next)
    }
    case 'stop': {
      if (s.phase !== 'running') return none(s)
      return none(stopped(s, ev.reason))
    }
  }
}
