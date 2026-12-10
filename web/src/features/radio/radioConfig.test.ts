// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { configDiff } from './RadioPage'

const base = {
  name: 'Base', lat: '51.5', lon: '-0.1', tx_power: '20', freq_mhz: '869.618', bandwidth_hz: 62500, sf: 8, cr: 8, client_repeat: false,
  manual_add_contacts: false, telemetry_base: 0, telemetry_loc: 0, telemetry_env: 0, advert_loc_share: false, multi_acks: 0, path_hash_mode: 0,
}

describe('radio config diff', () => {
  it('is empty when nothing changed', () => {
    expect(configDiff(base, { ...base })).toEqual({})
  })
  it('sends only changed fields with backend units', () => {
    expect(configDiff(base, { ...base, name: ' Base 2 ', freq_mhz: '869.525', sf: 11, advert_loc_share: true })).toEqual({
      name: 'Base 2',
      freq_khz: 869525,
      sf: 11,
      advert_loc_share: true,
    })
  })
  it('compares numbers numerically, not as strings', () => {
    expect(configDiff(base, { ...base, lat: '51.50', tx_power: '20' })).toEqual({})
  })
})
