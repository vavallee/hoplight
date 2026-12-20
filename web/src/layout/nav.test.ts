// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { NAV } from './Shell'

describe('navigation', () => {
  it('has an About entry under Settings that needs no permission', () => {
    const settings = NAV.find((s) => s.section === 'Settings')
    const about = settings?.items.find((i) => i.to === '/about')
    expect(about?.label).toBe('About')
    expect(about?.perm).toBeUndefined()
  })

  it('lists every destination once', () => {
    const all = NAV.flatMap((s) => s.items.map((i) => i.to))
    expect(new Set(all).size).toBe(all.length)
  })
})
