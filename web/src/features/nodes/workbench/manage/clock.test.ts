// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { clockStatus, parseCliClock, skewFromLogin, skewText, syncOutcome } from './clock'

describe('clock command reply', () => {
  it('parses "HH:MM - D/M/YYYY UTC" as UTC, day before month', () => {
    expect(parseCliClock('14:03 - 20/12/2026 UTC')).toBe(Date.UTC(2026, 11, 20, 14, 3))
    expect(parseCliClock('09:05 - 2/1/2026 UTC')).toBe(Date.UTC(2026, 0, 2, 9, 5))
  })
  it('accepts the "OK - clock set: " form', () => expect(parseCliClock('OK - clock set: 14:03 - 20/12/2026 UTC')).toBe(Date.UTC(2026, 11, 20, 14, 3)))
  it('refuses other text', () => {
    expect(parseCliClock('Unknown command')).toBeNull()
    expect(parseCliClock('25:61 - 40/13/2026 UTC')).toBeNull()
  })
})

describe('sync reply', () => {
  it('set', () => expect(syncOutcome('OK - clock set: 14:03 - 20/12/2026 UTC')).toBe('set'))
  it('refused because the node is ahead', () => {
    expect(syncOutcome('ERR: clock cannot go backwards')).toBe('ahead')
    expect(syncOutcome('(ERR: clock cannot go backwards)')).toBe('ahead')
  })
  it('anything else is unknown', () => expect(syncOutcome('Unknown command')).toBe('unknown'))
})

describe('skew', () => {
  it('login: node time minus HopLight time at the moment of the login, positive when the node is ahead', () => {
    expect(skewFromLogin({ server_time: 1000 - 5400 }, 1_000_000)).toBe(-5400)
    expect(skewFromLogin({ server_time: 0 }, 1_000_000)).toBeNull()
  })
  it('words', () => {
    expect(skewText(0)).toBe('in step')
    expect(skewText(-5400)).toBe('1 h 30 min behind')
    expect(skewText(45)).toBe('45 s ahead')
    expect(skewText(null)).toBe('unknown')
  })
  it('status thresholds are the ones the server uses for NodeClock', () => {
    expect(clockStatus(119)).toBe('ok')
    expect(clockStatus(-120)).toBe('drift')
    expect(clockStatus(3599)).toBe('drift')
    expect(clockStatus(-3600)).toBe('wrong')
  })
})
