// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { TxState } from '../../../../api/types'
import { LOOP_LIMITS, idleLoop, step, type LoopEffect, type LoopEvent, type LoopLimits, type LoopState, type Outcome, type StopReason } from './loopMachine'

export type { Outcome }

export interface RunnerDeps {
  now: () => number
  /** One read of GET /radio/tx. */
  fetchTx: () => Promise<TxState>
  /** One trace through the paced trace endpoint. Resolves with whether it came back; rejects on a failed request. */
  sendTrace: () => Promise<Outcome>
  onChange: (s: LoopState) => void
  limits?: LoopLimits
}

/**
 * Runs the loop machine: owns the single timer and carries out its effects. It
 * keeps no second copy of the rules, so everything it sends was allowed by
 * `step`, and `step` allows one trace in flight and one server reading in
 * flight at most. The next check is scheduled only when neither is out.
 */
export class AimLoopRunner {
  state: LoopState = idleLoop()
  private timer: ReturnType<typeof setTimeout> | null = null
  private disposed = false

  constructor(private deps: RunnerDeps) {}

  private get limits() {
    return this.deps.limits ?? LOOP_LIMITS
  }

  start() {
    if (!this.disposed) this.dispatch({ type: 'start', now: this.deps.now() })
  }

  stop(reason: StopReason = 'operator') {
    this.dispatch({ type: 'stop', now: this.deps.now(), reason })
  }

  /** Leaving the view: stop, cancel the timer, and ignore everything that arrives later. */
  dispose() {
    this.stop('left')
    this.disposed = true
    this.clear()
  }

  private clear() {
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
  }

  private dispatch(ev: LoopEvent) {
    const { state, effect } = step(this.state, ev, this.limits)
    const changed = state !== this.state
    this.state = state
    if (changed && !(this.disposed && ev.type !== 'stop')) this.deps.onChange(state)
    this.carryOut(effect, state.run)
    this.schedule()
  }

  private carryOut(effect: LoopEffect, run: number) {
    if (effect === 'fetchTx') {
      this.deps
        .fetchTx()
        .then((tx) => tx, () => null)
        .then((tx) => !this.disposed && this.dispatch({ type: 'txRead', run, now: this.deps.now(), tx }))
    } else if (effect === 'send') {
      this.deps
        .sendTrace()
        .then((o) => o, (): Outcome => 'error')
        .then((outcome) => this.dispatch({ type: 'result', run, now: this.deps.now(), outcome }))
    }
  }

  private schedule() {
    this.clear()
    const s = this.state
    if (this.disposed || s.phase !== 'running' || s.inflight || s.checking) return
    const delay = Math.max(0, s.notBefore - this.deps.now())
    this.timer = setTimeout(() => {
      this.timer = null
      this.dispatch({ type: 'check', now: this.deps.now() })
    }, delay)
  }
}
