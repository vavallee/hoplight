// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { afterEach, describe, expect, it, vi } from 'vitest'
import { readStoredPref, writeStoredPref } from './storedPref'

afterEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
})

describe('storedPref', () => {
  it('reads back what was written, and null when nothing was', () => {
    expect(readStoredPref('k')).toBeNull()
    writeStoredPref('k', 'v')
    expect(readStoredPref('k')).toBe('v')
  })
  it('writing null removes the value', () => {
    writeStoredPref('k', 'v')
    writeStoredPref('k', null)
    expect(readStoredPref('k')).toBeNull()
  })
  it('does not throw when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full')
    })
    expect(readStoredPref('k')).toBeNull()
    expect(() => writeStoredPref('k', 'v')).not.toThrow()
  })
})
