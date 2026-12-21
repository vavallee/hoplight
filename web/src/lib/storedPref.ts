// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

/**
 * A setting kept in this browser. Reads and writes never throw: storage can be
 * blocked (private mode) or full, and a setting that cannot be kept is simply
 * not remembered.
 */
export function readStoredPref(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

export function writeStoredPref(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    /* not remembered */
  }
}
