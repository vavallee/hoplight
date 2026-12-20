// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useEffect, useState } from 'react'

export type WakeState = 'unsupported' | 'idle' | 'held' | 'refused'

interface Sentinel {
  release: () => Promise<void>
}
type WakeNav = { wakeLock?: { request: (t: 'screen') => Promise<Sentinel> } }

/** Keeps the screen awake while `active` (the loop is running), where the Screen Wake Lock API exists; released when inactive or unmounted. */
export function useWakeLock(active: boolean): WakeState {
  const supported = typeof navigator !== 'undefined' && !!(navigator as WakeNav).wakeLock
  const [held, setHeld] = useState<'held' | 'refused' | null>(null)
  useEffect(() => {
    if (!active || !supported) return
    let sentinel: Sentinel | null = null
    let gone = false
    ;(navigator as WakeNav).wakeLock!.request('screen').then(
      (s) => {
        if (gone) void s.release()
        else {
          sentinel = s
          setHeld('held')
        }
      },
      () => !gone && setHeld('refused'),
    )
    return () => {
      gone = true
      setHeld(null)
      void sentinel?.release().catch(() => {})
    }
  }, [active, supported])
  if (!supported) return 'unsupported'
  return active ? (held ?? 'idle') : 'idle'
}
