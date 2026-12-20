// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { buildChannel, releaseUrl } from './aboutInfo'

describe('buildChannel', () => {
  it.each([
    ['0.1.0', 'Release'],
    ['1.12.3', 'Release'],
    ['0.1.0-alpha.1', 'Pre-release'],
    ['2.0.0-rc.2', 'Pre-release'],
    ['edge', 'Rolling build of main'],
    ['dev', 'Local build'],
    ['', 'Unknown'],
    ['sha-1234567', 'Unknown'],
  ])('%j is %s', (version, want) => {
    expect(buildChannel(version)).toBe(want)
  })
})

describe('releaseUrl', () => {
  it('points a tagged version at its GitHub release, which carries a leading v', () => {
    expect(releaseUrl('0.1.0-alpha.1')).toBe('https://github.com/vavallee/hoplight/releases/tag/v0.1.0-alpha.1')
    expect(releaseUrl('1.2.3')).toBe('https://github.com/vavallee/hoplight/releases/tag/v1.2.3')
  })
  it.each(['edge', 'dev', '', 'sha-1234567', '0.1', 'v0.1.0'])('has no release for %j', (version) => {
    expect(releaseUrl(version)).toBeNull()
  })
})
