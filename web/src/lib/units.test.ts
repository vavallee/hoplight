// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { distanceIn, formatDistance, lppInUnits, temperatureIn } from './format'

describe('distance units', () => {
  it('keeps kilometres in metric', () => {
    expect(distanceIn(11.1, 'metric')).toEqual({ value: 11.1, unit: 'km' })
    expect(formatDistance(11.14, 'metric')).toBe('11.1 km')
  })
  it('converts to miles in imperial', () => {
    expect(distanceIn(1.609344, 'imperial').value).toBeCloseTo(1, 9)
    expect(formatDistance(160.9344, 'imperial')).toBe('100.0 mi')
    expect(formatDistance(0, 'imperial')).toBe('0.0 mi')
  })
})

describe('temperature units', () => {
  it('keeps Celsius in metric', () => {
    expect(temperatureIn(21.5, 'metric')).toEqual({ value: 21.5, unit: '°C' })
  })
  it('converts to Fahrenheit in imperial', () => {
    expect(temperatureIn(0, 'imperial')).toEqual({ value: 32, unit: '°F' })
    expect(temperatureIn(-40, 'imperial').value).toBe(-40)
    expect(temperatureIn(100, 'imperial').value).toBe(212)
  })
})

describe('telemetry readings in the chosen units', () => {
  const temp = { channel: 1, type: 103, name: 'temperature', value: 20, unit: '°C' }
  const volts = { channel: 1, type: 116, name: 'voltage', value: 4.1, unit: 'V' }

  it('converts only temperatures, and only for imperial', () => {
    expect(lppInUnits(temp, 'imperial')).toEqual({ ...temp, value: 68, unit: '°F' })
    expect(lppInUnits(temp, 'metric')).toBe(temp)
    expect(lppInUnits(volts, 'imperial')).toBe(volts)
  })
  it('leaves readings that are not plain numbers alone', () => {
    const gps = { channel: 2, type: 136, name: 'gps', value: { latitude: 1, longitude: 2 } }
    expect(lppInUnits(gps, 'imperial')).toBe(gps)
  })
})
