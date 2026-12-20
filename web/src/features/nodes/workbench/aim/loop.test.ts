// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TxState } from '../../../../api/types'
import { LOOP_LIMITS, idleLoop, intervalMs, step, type LoopEvent, type LoopLimits, type LoopState, type StopReason } from './loopMachine'
import { AimLoopRunner, type Outcome, type RunnerDeps } from './loopRunner'

const tx = (o: Partial<TxState> = {}): TxState => ({ min_gap_ms: 2000, next_allowed_at: null, queued: 0, estimated_wait_ms: 0, queue_limit_ms: 30_000, busy: false, user_limit_per_minute: 30, user_used: 0, ...o })

describe('intervalMs', () => {
  it('is the larger of the server gap and the loop floor', () => {
    expect(intervalMs(tx({ min_gap_ms: 2000 }))).toBe(LOOP_LIMITS.floorIntervalMs)
    expect(intervalMs(tx({ min_gap_ms: 12_000 }))).toBe(12_000)
  })
})

function run(s: LoopState, ev: LoopEvent) {
  return step(s, ev)
}

describe('step (pure)', () => {
  it('start checks the server first and never sends on its own', () => {
    const r = run(idleLoop(), { type: 'start', now: 1000 })
    expect(r.effect).toBe('fetchTx')
    expect(r.state).toMatchObject({ phase: 'running', checking: true, inflight: false, sent: 0 })
  })
  it('a check before notBefore does nothing', () => {
    let s = run(idleLoop(), { type: 'start', now: 0 }).state
    s = run(s, { type: 'txRead', run: s.run, now: 10, tx: tx({ busy: true }) }).state
    expect(s.notBefore).toBeGreaterThan(10)
    expect(run(s, { type: 'check', now: 11 }).effect).toBeNull()
  })
  it('sends once the server allows, and marks one request in flight', () => {
    let s = run(idleLoop(), { type: 'start', now: 0 }).state
    const r = run(s, { type: 'txRead', run: s.run, now: 5, tx: tx() })
    expect(r.effect).toBe('send')
    expect(r.state).toMatchObject({ inflight: true, sent: 1, lastSentAt: 5, waiting: 'reply' })
    s = r.state
    // While in flight a check can never send a second one.
    expect(run(s, { type: 'check', now: 6000 }).effect).toBeNull()
  })
  it('does not send while the server says busy, and waits for the slot it names', () => {
    const s0 = run(idleLoop(), { type: 'start', now: 0 }).state
    const busy = run(s0, { type: 'txRead', run: s0.run, now: 5, tx: tx({ busy: true, estimated_wait_ms: 40_000 }) })
    expect(busy.effect).toBeNull()
    expect(busy.state.waiting).toBe('busy')
    const slot = run(s0, { type: 'txRead', run: s0.run, now: 5, tx: tx({ estimated_wait_ms: 7000, queued: 2 }) })
    expect(slot.effect).toBeNull()
    expect(slot.state).toMatchObject({ waiting: 'slot', notBefore: 5 + 7000 })
  })
  it('waits when the caller has used its allowance for the minute', () => {
    const s0 = run(idleLoop(), { type: 'start', now: 0 }).state
    const r = run(s0, { type: 'txRead', run: s0.run, now: 5, tx: tx({ user_used: 30, user_limit_per_minute: 30 }) })
    expect(r.effect).toBeNull()
    expect(r.state.waiting).toBe('allowance')
  })
  it('stops after the maximum count, even when everything else allows another', () => {
    const limits = { ...LOOP_LIMITS, maxDurationMs: 1e12 }
    const go = (s: LoopState, ev: LoopEvent) => step(s, ev, limits)
    let s = go(idleLoop(), { type: 'start', now: 0 }).state
    let now = 0
    for (let i = 0; i < LOOP_LIMITS.maxTraces; i++) {
      now += 20_000
      s = go(s, { type: 'txRead', run: s.run, now, tx: tx() }).state
      s = go(s, { type: 'result', run: s.run, now, outcome: 'answered' }).state
      if (s.phase === 'running') s = go(s, { type: 'check', now: s.notBefore }).state
    }
    expect(s).toMatchObject({ phase: 'stopped', stopReason: 'count', sent: LOOP_LIMITS.maxTraces })
  })
  it('stops when the duration is used up', () => {
    let s = run(idleLoop(), { type: 'start', now: 0 }).state
    s = run(s, { type: 'txRead', run: s.run, now: 1, tx: tx({ busy: true }) }).state
    const r = run(s, { type: 'check', now: LOOP_LIMITS.maxDurationMs + 1 })
    s = r.state
    expect(r.effect).toBeNull()
    expect(s).toMatchObject({ phase: 'stopped', stopReason: 'duration' })
  })
  it('stops after consecutive request errors and after consecutive silence, not before', () => {
    let s = run(idleLoop(), { type: 'start', now: 0 }).state
    for (let i = 0; i < LOOP_LIMITS.maxRequestErrors; i++) {
      expect(s.phase).toBe('running')
      s = run(s, { type: 'txRead', run: s.run, now: i * 10, tx: tx() }).state
      s = run(s, { type: 'result', run: s.run, now: i * 10, outcome: 'error' }).state
      if (s.phase === 'running') s = run(s, { type: 'check', now: s.notBefore }).state
    }
    expect(s).toMatchObject({ phase: 'stopped', stopReason: 'errors' })

    let q = run(idleLoop(), { type: 'start', now: 0 }).state
    for (let i = 0; i < LOOP_LIMITS.maxSilent; i++) {
      expect(q.phase).toBe('running')
      q = run(q, { type: 'txRead', run: q.run, now: i * 10, tx: tx() }).state
      q = run(q, { type: 'result', run: q.run, now: i * 10, outcome: 'unanswered' }).state
      if (q.phase === 'running') q = run(q, { type: 'check', now: q.notBefore }).state
    }
    expect(q).toMatchObject({ phase: 'stopped', stopReason: 'silent' })
  })
  it('an answer resets both consecutive counters', () => {
    let s = run(idleLoop(), { type: 'start', now: 0 }).state
    s = run(s, { type: 'txRead', run: s.run, now: 1, tx: tx() }).state
    s = run(s, { type: 'result', run: s.run, now: 2, outcome: 'error' }).state
    expect(s.errors).toBe(1)
    s = run(s, { type: 'check', now: s.notBefore }).state
    s = run(s, { type: 'txRead', run: s.run, now: s.notBefore, tx: tx() }).state
    s = run(s, { type: 'result', run: s.run, now: s.notBefore + 1, outcome: 'answered' }).state
    expect(s).toMatchObject({ errors: 0, silent: 0, answered: 1 })
  })
  it('a server reading that cannot be fetched counts as an error and does not send', () => {
    const s0 = run(idleLoop(), { type: 'start', now: 0 }).state
    const r = run(s0, { type: 'txRead', run: s0.run, now: 1, tx: null })
    expect(r.effect).toBeNull()
    expect(r.state.errors).toBe(1)
  })
  it.each<StopReason>(['operator', 'left', 'hidden'])('stop(%s) stops a running loop and keeps an in-flight request marked', (reason) => {
    let s = run(idleLoop(), { type: 'start', now: 0 }).state
    s = run(s, { type: 'txRead', run: s.run, now: 1, tx: tx() }).state
    const r = run(s, { type: 'stop', now: 2, reason })
    expect(r.state).toMatchObject({ phase: 'stopped', stopReason: reason, inflight: true })
    expect(r.effect).toBeNull()
    // Nothing is sent after the stop, whatever arrives.
    expect(run(r.state, { type: 'check', now: 99_999 }).effect).toBeNull()
    expect(run(r.state, { type: 'txRead', run: r.state.run, now: 99_999, tx: tx() }).effect).toBeNull()
    expect(run(r.state, { type: 'result', run: r.state.run, now: 3, outcome: 'answered' }).state.inflight).toBe(false)
  })
})

describe('AimLoopRunner against fake timers', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
  })
  afterEach(() => vi.useRealTimers())

  interface Rig {
    deps: RunnerDeps
    sends: number[]
    states: LoopState[]
    inflightMax: number
    setTx: (t: TxState) => void
    setOutcome: (f: (n: number) => Outcome | Error) => void
    runner: AimLoopRunner
  }
  function rig(opts: { sendMs?: number; limits?: Partial<LoopLimits> } = {}): Rig {
    let current = tx()
    let outcome: (n: number) => Outcome | Error = () => 'answered'
    const sends: number[] = []
    const states: LoopState[] = []
    let live = 0
    const r = { inflightMax: 0 } as Rig
    const deps: RunnerDeps = {
      now: () => Date.now(),
      fetchTx: async () => current,
      sendTrace: () =>
        new Promise<Outcome>((resolve, reject) => {
          sends.push(Date.now())
          live++
          r.inflightMax = Math.max(r.inflightMax, live)
          const o = outcome(sends.length)
          setTimeout(() => {
            live--
            if (o instanceof Error) reject(o)
            else resolve(o)
          }, opts.sendMs ?? 3000)
        }),
      onChange: (s) => states.push(s),
      limits: { ...LOOP_LIMITS, ...opts.limits },
    }
    Object.assign(r, { deps, sends, states, setTx: (t: TxState) => (current = t), setOutcome: (f: (n: number) => Outcome | Error) => (outcome = f), runner: new AimLoopRunner(deps) })
    return r
  }

  it('never sends faster than the server gap or the loop floor, and never two at once', async () => {
    const r = rig({ sendMs: 9000 })
    r.setTx(tx({ min_gap_ms: 12_000 }))
    r.runner.start()
    await vi.advanceTimersByTimeAsync(LOOP_LIMITS.maxDurationMs)
    expect(r.sends.length).toBeGreaterThan(5)
    for (let i = 1; i < r.sends.length; i++) expect(r.sends[i]! - r.sends[i - 1]!).toBeGreaterThanOrEqual(12_000)
    expect(r.inflightMax).toBe(1)
  })
  it('with a small server gap the loop floor still applies', async () => {
    const r = rig({ sendMs: 100 })
    r.runner.start()
    await vi.advanceTimersByTimeAsync(60_000)
    for (let i = 1; i < r.sends.length; i++) expect(r.sends[i]! - r.sends[i - 1]!).toBeGreaterThanOrEqual(LOOP_LIMITS.floorIntervalMs)
    expect(r.sends.length).toBeLessThanOrEqual(Math.floor(60_000 / LOOP_LIMITS.floorIntervalMs) + 1)
  })
  it('does not send while the server reports busy, and resumes when it does not', async () => {
    const r = rig()
    r.setTx(tx({ busy: true, estimated_wait_ms: 60_000 }))
    r.runner.start()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(r.sends).toHaveLength(0)
    r.setTx(tx())
    await vi.advanceTimersByTimeAsync(40_000)
    expect(r.sends.length).toBeGreaterThan(0)
  })
  it('stops at the maximum count', async () => {
    const r = rig({ sendMs: 10, limits: { maxTraces: 4 } })
    r.runner.start()
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(r.sends).toHaveLength(4)
    expect(r.runner.state).toMatchObject({ phase: 'stopped', stopReason: 'count' })
  })
  it('stops at the maximum duration', async () => {
    const r = rig({ sendMs: 10, limits: { maxDurationMs: 30_000 } })
    r.runner.start()
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(r.runner.state).toMatchObject({ phase: 'stopped', stopReason: 'duration' })
    expect(r.sends.length).toBeLessThanOrEqual(7)
  })
  it('stops after repeated request errors', async () => {
    const r = rig({ sendMs: 10 })
    r.setOutcome(() => new Error('boom'))
    r.runner.start()
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(r.sends).toHaveLength(LOOP_LIMITS.maxRequestErrors)
    expect(r.runner.state.stopReason).toBe('errors')
  })
  it('stops after repeated silence', async () => {
    const r = rig({ sendMs: 10 })
    r.setOutcome(() => 'unanswered')
    r.runner.start()
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(r.sends).toHaveLength(LOOP_LIMITS.maxSilent)
    expect(r.runner.state.stopReason).toBe('silent')
  })
  it('stop() and dispose() halt the loop and cancel the timer', async () => {
    const r = rig({ sendMs: 10 })
    r.runner.start()
    await vi.advanceTimersByTimeAsync(7000)
    const n = r.sends.length
    r.runner.stop('operator')
    await vi.advanceTimersByTimeAsync(60_000)
    expect(r.sends).toHaveLength(n)
    expect(r.runner.state.stopReason).toBe('operator')

    const r2 = rig({ sendMs: 10 })
    r2.runner.start()
    await vi.advanceTimersByTimeAsync(7000)
    r2.runner.dispose()
    const m = r2.sends.length
    await vi.advanceTimersByTimeAsync(60_000)
    expect(r2.sends).toHaveLength(m)
    expect(r2.runner.state.stopReason).toBe('left')
    expect(vi.getTimerCount()).toBe(0)
  })
  it('a stop while a trace is in flight does not send another when that one returns', async () => {
    const r = rig({ sendMs: 20_000 })
    r.runner.start()
    await vi.advanceTimersByTimeAsync(1000)
    expect(r.sends).toHaveLength(1)
    r.runner.stop('hidden')
    await vi.advanceTimersByTimeAsync(120_000)
    expect(r.sends).toHaveLength(1)
    expect(r.runner.state).toMatchObject({ inflight: false, stopReason: 'hidden' })
  })
  it('restarting while the previous trace is still out waits for it', async () => {
    const r = rig({ sendMs: 20_000 })
    r.runner.start()
    await vi.advanceTimersByTimeAsync(1000)
    r.runner.stop('operator')
    r.runner.start()
    await vi.advanceTimersByTimeAsync(5000)
    expect(r.sends).toHaveLength(1)
    expect(r.inflightMax).toBe(1)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(r.inflightMax).toBe(1)
  })
})
