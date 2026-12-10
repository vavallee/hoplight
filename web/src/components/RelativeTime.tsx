// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useSyncExternalStore } from 'react'
import { absoluteTime, relativeTime } from '../lib/format'

// One shared 5 s ticker for every relative timestamp on screen.
let now = Date.now()
const subs = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | null = null

function subscribe(fn: () => void) {
  subs.add(fn)
  if (!timer) {
    timer = setInterval(() => {
      now = Date.now()
      subs.forEach((s) => s())
    }, 5000)
  }
  return () => {
    subs.delete(fn)
    if (subs.size === 0 && timer) {
      clearInterval(timer)
      timer = null
    }
  }
}

export function useNow(): number {
  return useSyncExternalStore(subscribe, () => now, () => now)
}

/** `ms` is Unix milliseconds; pass `secs` instead for second timestamps. */
export function RelativeTime({ ms, secs, className }: { ms?: number | null; secs?: number | null; className?: string }) {
  const t = ms ?? (secs ? secs * 1000 : 0)
  const n = useNow()
  if (!t) return <span className={className ?? 'text-zinc-500'}>never</span>
  return (
    <time dateTime={new Date(t).toISOString()} title={absoluteTime(t)} className={className}>
      {relativeTime(t, Math.max(n, Date.now() - 1000))}
    </time>
  )
}
