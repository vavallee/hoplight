// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { LOOP_LIMITS, type LoopLimits, type LoopState, type StopReason, type Waiting } from './loopMachine'

const mmss = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor((ms % 60_000) / 1000)).padStart(2, '0')}`

/** The limits, printed on screen next to the Start button. */
export function limitsText(l: LoopLimits = LOOP_LIMITS): string {
  return `Each run stops by itself after ${l.maxTraces} traces or ${Math.round(l.maxDurationMs / 60_000)} minutes, after ${l.maxRequestErrors} failed requests in a row, after ${l.maxSilent} traces in a row with no reply, when you leave this view, and when this tab is hidden. One trace at a time, at least ${Math.round(l.floorIntervalMs / 1000)} s apart and never closer than the radio's own gap.`
}

export const STOP_TEXT: Record<StopReason, string> = {
  operator: 'Stopped by you.',
  count: 'Stopped: the run reached its maximum number of traces.',
  duration: 'Stopped: the run reached its maximum time.',
  left: 'Stopped: you left this view.',
  hidden: 'Stopped: this tab was hidden. Start again when you are back.',
  errors: 'Stopped: requests kept failing.',
  silent: 'Stopped: the repeater did not answer several traces in a row.',
}

/** What the loop is waiting for, as a phrase after "Waiting for". */
export function waitingText(w: Waiting, s: Pick<LoopState, 'sent'>): string {
  switch (w) {
    case 'checking':
      return "the radio's transmit pacing to be read"
    case 'interval':
      return 'the pause between traces'
    case 'slot':
      return "the radio's next free transmit slot"
    case 'busy':
      return "the radio's transmit queue, which is busy"
    case 'allowance':
      return 'your allowance of transmissions for this minute'
    case 'reply':
      return `the reply to trace ${s.sent}`
    default:
      return ''
  }
}

/** Seconds left to a time, rounded up; never below zero. */
export const secsUntil = (at: number, now: number) => Math.max(0, Math.ceil((at - now) / 1000))

export { mmss }
