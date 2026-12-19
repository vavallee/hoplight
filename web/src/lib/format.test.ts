// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import {
  bandwidthKHz,
  battery,
  batteryPercent,
  bytes,
  coord,
  duration,
  freqMHz,
  num,
  relativeTime,
  shortKey,
  snrText,
  windowToMs,
} from './format'

describe('relativeTime', () => {
  const now = 1_700_000_000_000
  it.each([
    [0, 'never'],
    [now - 2_000, 'just now'],
    [now + 4_000, 'just now'],
    [now - 30_000, '30s ago'],
    [now - 5 * 60_000, '5m ago'],
    [now - 3 * 3_600_000, '3h ago'],
    [now - 2 * 86_400_000, '2d ago'],
    [now - 90 * 86_400_000, '3mo ago'],
    [now - 800 * 86_400_000, '2y ago'],
    [now + 5 * 60_000, 'in 5m'],
  ])('%s is %s', (ms, want) => {
    expect(relativeTime(ms, now)).toBe(want)
  })
})

describe('duration', () => {
  it.each([
    [0, '0s'],
    [59, '59s'],
    [125, '2m 5s'],
    [3_700, '1h 1m'],
    [90_000, '1d 1h'],
    [-5, '0s'],
    [59.9, '59s'],
  ])('%s seconds is %s', (secs, want) => {
    expect(duration(secs)).toBe(want)
  })

  it.each([null, undefined, NaN])('shows a dash for %s', (v) => {
    expect(duration(v)).toBe('—')
  })
})

describe('bytes', () => {
  it.each([
    [0, '0 B'],
    [1023, '1023 B'],
    [1024, '1.0 KB'],
    [10 * 1024, '10 KB'],
    [1536, '1.5 KB'],
    [5 * 1024 ** 3, '5.0 GB'],
    [5000 * 1024 ** 4, '5000 TB'],
  ])('%s is %s', (n, want) => {
    expect(bytes(n)).toBe(want)
  })
  it('shows a dash when unknown', () => {
    expect(bytes(null)).toBe('—')
    expect(bytes(undefined)).toBe('—')
  })
})

describe('radio units', () => {
  it('formats frequency in MHz', () => {
    expect(freqMHz(910525)).toBe('910.525 MHz')
    expect(freqMHz(0)).toBe('—')
    expect(freqMHz(undefined)).toBe('—')
  })

  it('formats bandwidth without a needless decimal', () => {
    expect(bandwidthKHz(250_000)).toBe('250 kHz')
    expect(bandwidthKHz(62_500)).toBe('62.5 kHz')
    expect(bandwidthKHz(undefined)).toBe('—')
  })

  it('formats SNR with two decimals only when fractional', () => {
    expect(snrText(7)).toBe('7 dB')
    expect(snrText(-2.5)).toBe('-2.50 dB')
    expect(snrText(0)).toBe('0 dB')
    expect(snrText(null)).toBe('—')
  })
})

describe('battery', () => {
  it('formats volts', () => {
    expect(battery(4150)).toBe('4.15 V')
    expect(battery(0)).toBe('—')
    expect(battery(null)).toBe('—')
  })

  it.each([
    [3000, 0],
    [3600, 50],
    [4200, 100],
    [2500, 0],
    [4500, 100],
  ])('%s mV is %s%%', (mv, pct) => {
    expect(batteryPercent(mv)).toBe(pct)
  })

  it('has no percentage without a reading', () => {
    expect(batteryPercent(0)).toBeNull()
    expect(batteryPercent(undefined)).toBeNull()
  })
})

describe('small helpers', () => {
  it('formats numbers with fixed digits', () => {
    expect(num(1234.5678, 2)).toBe('1,234.57')
    expect(num(3)).toBe('3')
    expect(num(NaN)).toBe('—')
    expect(num(null)).toBe('—')
  })

  it('shortens keys', () => {
    expect(shortKey('c0ffee01aabbccdd')).toBe('c0ffee01')
    expect(shortKey('abc', 8)).toBe('abc')
    expect(shortKey('')).toBe('')
  })

  it('formats coordinates to five places', () => {
    expect(coord(51.5)).toBe('51.50000')
    expect(coord(undefined)).toBe('—')
  })
})

describe('windowToMs', () => {
  it.each([
    ['30s', 30_000],
    ['15m', 900_000],
    ['168h', 604_800_000],
    ['2d', 172_800_000],
  ])('%s is %s ms', (w, want) => {
    expect(windowToMs(w)).toBe(want)
  })

  it.each(['', '1w', 'h', '1.5h', '-1h', '10'])('rejects %j', (w) => {
    expect(windowToMs(w)).toBe(0)
  })
})
