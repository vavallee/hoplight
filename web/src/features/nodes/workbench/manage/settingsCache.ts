// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { SettingValues } from './settings'

export interface SettingsSnapshot {
  /** When the read finished, Unix ms. */
  at: number
  values: SettingValues
  /** Regions the repeater allows and denies flood for; null when not read. */
  regions: { allowed: string[]; denied: string[] } | null
}

const k = (key: string) => `hoplight.repeaterSettings.${key}`

/** The last read of a repeater's settings, kept in sessionStorage so a reload shows it with its age. */
export function loadSnapshot(key: string): SettingsSnapshot | null {
  try {
    const raw = sessionStorage.getItem(k(key))
    if (!raw) return null
    const s = JSON.parse(raw) as Partial<SettingsSnapshot>
    if (typeof s.at !== 'number' || typeof s.values !== 'object' || s.values === null) return null
    const values: SettingValues = {}
    for (const [id, v] of Object.entries(s.values)) if (typeof v === 'string') values[id] = v
    return { at: s.at, values, regions: s.regions ?? null }
  } catch {
    return null
  }
}

export function saveSnapshot(key: string, s: SettingsSnapshot) {
  try {
    sessionStorage.setItem(k(key), JSON.stringify(s))
  } catch {
    // ignore: the form still works for this visit
  }
}
