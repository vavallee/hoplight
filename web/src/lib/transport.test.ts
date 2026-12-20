// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { isTcpEndpoint } from './transport'

describe('isTcpEndpoint', () => {
  it('is true for a tcp endpoint', () => {
    expect(isTcpEndpoint('tcp://192.0.2.10:5000')).toBe(true)
    expect(isTcpEndpoint('tcp://radio.example.net:5000')).toBe(true)
  })
  it('ignores case in the scheme', () => {
    expect(isTcpEndpoint('TCP://192.0.2.10:5000')).toBe(true)
  })
  it('is false for serial, simulator and empty endpoints', () => {
    expect(isTcpEndpoint('serial:///dev/ttyUSB0')).toBe(false)
    expect(isTcpEndpoint('simulator')).toBe(false)
    expect(isTcpEndpoint('none')).toBe(false)
    expect(isTcpEndpoint('')).toBe(false)
    expect(isTcpEndpoint(undefined)).toBe(false)
  })
  it('does not match a scheme that only starts with tcp', () => {
    expect(isTcpEndpoint('tcpx://192.0.2.10:5000')).toBe(false)
    expect(isTcpEndpoint('192.0.2.10:5000')).toBe(false)
  })
})
