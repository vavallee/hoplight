// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { LPPValue, RepeaterStatus, TelemetryPoint } from '../../../api/types'
import { lppRows, statusRows } from './historySeries'

const base: RepeaterStatus = {
  battery_mv: 4150, tx_queue_len: 0, noise_floor: -80, last_rssi: -30, packets_recv: 0, packets_sent: 0, tx_air_secs: 0, uptime_secs: 1000,
  sent_flood: 0, sent_direct: 0, recv_flood: 0, recv_direct: 0, err_events: 0, last_snr: 12, direct_dups: 0, flood_dups: 0, rx_air_secs: 0, recv_errors: 0,
}

function pt(ts: number, s: Partial<RepeaterStatus>): TelemetryPoint<RepeaterStatus> {
  return { id: ts, public_key: 'aa', ts, kind: 'status', data: { ...base, ...s } }
}

describe('statusRows', () => {
  it('sorts oldest first and turns counters into rates over the repeater uptime', () => {
    // API order is newest first.
    const rows = statusRows([
      pt(2_000, { uptime_secs: 1000 + 3600, tx_air_secs: 36, rx_air_secs: 72, recv_flood: 10, sent_direct: 4, recv_errors: 30 }),
      pt(1_000, {}),
    ])
    expect(rows.map((r) => r.ts)).toEqual([1_000, 2_000])
    expect(rows[0].tx_pct).toBeNull()
    expect(rows[1].tx_pct).toBeCloseTo(1)
    expect(rows[1].rx_pct).toBeCloseTo(2)
    expect(rows[1].recv_flood).toBeCloseTo(10)
    expect(rows[1].sent_direct).toBeCloseTo(4)
    expect(rows[1].recv_errors).toBeCloseTo(30)
    expect(rows[1].battery).toBeCloseTo(4.15)
    expect(rows[1].uptime_h).toBeCloseTo((1000 + 3600) / 3600)
  })

  it('gives no rate across a reboot', () => {
    const rows = statusRows([pt(2_000, { uptime_secs: 60, recv_flood: 1 }), pt(1_000, { uptime_secs: 90_000, recv_flood: 500 })])
    expect(rows[1].recv_flood).toBeNull()
    expect(rows[1].tx_pct).toBeNull()
  })

  it('drops the zero noise floor reported right after boot', () => {
    const rows = statusRows([pt(1_000, { noise_floor: 0 })])
    expect(rows[0].noise).toBeNull()
  })

  it('tolerates replies from firmware without optional counters', () => {
    const rows = statusRows([pt(2_000, { uptime_secs: 2000, rx_air_secs: undefined, recv_errors: undefined }), pt(1_000, { rx_air_secs: undefined, recv_errors: undefined })])
    expect(rows[1].rx_pct).toBeNull()
    expect(rows[1].recv_errors).toBeNull()
  })
})

describe('lppRows', () => {
  const lpp = (ts: number, data: LPPValue[]): TelemetryPoint<LPPValue[]> => ({ id: ts, public_key: 'aa', ts, kind: 'lpp', data })

  it('makes one column per numeric sensor and skips other shapes', () => {
    const out = lppRows([
      lpp(2_000, [
        { channel: 1, type: 116, name: 'voltage', value: 4.15, unit: 'V' },
        { channel: 1, type: 103, name: 'temperature', value: 11, unit: '°C' },
        { channel: 1, type: 136, name: 'gps', value: { lat: 1, lon: 2 } },
      ]),
      lpp(1_000, [{ channel: 1, type: 116, name: 'voltage', value: 4.1, unit: 'V' }]),
    ])
    expect(out.sensors.map((s) => s.id)).toEqual(['voltage_1', 'temperature_1'])
    expect(out.rows).toEqual([
      { ts: 1_000, voltage_1: 4.1 },
      { ts: 2_000, voltage_1: 4.15, temperature_1: 11 },
    ])
  })

  it('names the channel when a sensor appears on more than one', () => {
    const out = lppRows([lpp(1_000, [
      { channel: 1, type: 103, name: 'temperature', value: 11 },
      { channel: 2, type: 103, name: 'temperature', value: 20 },
    ])])
    expect(out.sensors.map((s) => s.label)).toEqual(['temperature (ch 1)', 'temperature (ch 2)'])
  })

  it('ignores replies that are not a list of values', () => {
    expect(lppRows([{ id: 1, public_key: 'aa', ts: 1, kind: 'lpp', data: { battery_mv: 1 } as unknown as LPPValue[] }]).rows).toEqual([])
  })
})
