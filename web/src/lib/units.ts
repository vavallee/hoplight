// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useCallback, useSyncExternalStore } from 'react'
import type { UnitSystem } from './format'

const STORE = 'hoplight.units'

const listeners = new Set<() => void>()

export function loadUnits(): UnitSystem {
  return localStorage.getItem(STORE) === 'imperial' ? 'imperial' : 'metric'
}

export function saveUnits(units: UnitSystem): void {
  localStorage.setItem(STORE, units)
  listeners.forEach((notify) => notify())
}

function subscribe(notify: () => void): () => void {
  listeners.add(notify)
  window.addEventListener('storage', notify)
  return () => {
    listeners.delete(notify)
    window.removeEventListener('storage', notify)
  }
}

/** The unit system chosen in this browser, shared by every component that shows a distance or temperature. */
export function useUnits(): [UnitSystem, (units: UnitSystem) => void] {
  const units = useSyncExternalStore(subscribe, loadUnits)
  return [units, useCallback(saveUnits, [])]
}
