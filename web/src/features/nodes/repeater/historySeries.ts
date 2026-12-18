// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { LPPValue, RepeaterStatus, TelemetryPoint } from '../../../api/types'

/** One chart row: a timestamp (ms) and any number of named values. */
export type Row = { ts: number } & Record<string, number | null>

const n = (v: number | undefined | null): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/**
 * Turns stored status replies (newest first, as the API returns them) into
 * chart rows, oldest first.
 *
 * Gauges (battery, noise, signal, queue, uptime) are copied as reported. A
 * noise floor of 0 is dropped: the firmware reports 0 until it has measured
 * one, which happens for a few seconds after every boot.
 *
 * Counters (airtime, packets, errors, duplicates) become rates between two
 * consecutive replies, using the repeater's own uptime as the clock. When
 * uptime went down the repeater rebooted and its counters restarted, so that
 * interval has no rate.
 */
export function statusRows(points: TelemetryPoint<RepeaterStatus>[]): Row[] {
  const asc = points.filter((p) => p.data && typeof p.data === 'object').sort((a, b) => a.ts - b.ts)
  const rows: Row[] = []
  let prev: RepeaterStatus | undefined
  for (const p of asc) {
    const s = p.data
    const noise = n(s.noise_floor)
    const row: Row = {
      ts: p.ts,
      battery: n(s.battery_mv) !== null ? s.battery_mv / 1000 : null,
      noise: noise === 0 ? null : noise,
      rssi: n(s.last_rssi),
      snr: n(s.last_snr),
      queue: n(s.tx_queue_len),
      err_events: n(s.err_events),
      uptime_h: n(s.uptime_secs) !== null ? s.uptime_secs / 3600 : null,
    }
    const dt = prev && n(s.uptime_secs) !== null && n(prev.uptime_secs) !== null ? s.uptime_secs - prev.uptime_secs : 0
    const rate = (cur: number | undefined, old: number | undefined, scale: number): number | null => {
      if (!prev || dt <= 0) return null
      const c = n(cur)
      const o = n(old)
      if (c === null || o === null || c < o) return null
      return ((c - o) / dt) * scale
    }
    row.tx_pct = rate(s.tx_air_secs, prev?.tx_air_secs, 100)
    row.rx_pct = rate(s.rx_air_secs, prev?.rx_air_secs, 100)
    row.recv_flood = rate(s.recv_flood, prev?.recv_flood, 3600)
    row.recv_direct = rate(s.recv_direct, prev?.recv_direct, 3600)
    row.sent_flood = rate(s.sent_flood, prev?.sent_flood, 3600)
    row.sent_direct = rate(s.sent_direct, prev?.sent_direct, 3600)
    row.recv_errors = rate(s.recv_errors, prev?.recv_errors, 3600)
    row.flood_dups = rate(s.flood_dups, prev?.flood_dups, 3600)
    row.direct_dups = rate(s.direct_dups, prev?.direct_dups, 3600)
    row.recv_total = rate(s.packets_recv, prev?.packets_recv, 3600)
    // Share of everything the radio picked up that it could not decode.
    const e = row.recv_errors
    const g = row.recv_total
    row.err_pct = e !== null && g !== null && e + g > 0 ? (100 * e) / (e + g) : null
    rows.push(row)
    prev = s
  }
  return rows
}

export interface Sensor {
  id: string
  label: string
  unit: string
}

/**
 * Turns stored telemetry replies (newest first) into one row per reply,
 * oldest first, with one column per numeric sensor (name and channel).
 * Non-numeric values (GPS fixes, accelerometer readings) are skipped.
 */
export function lppRows(points: TelemetryPoint<LPPValue[]>[]): { sensors: Sensor[]; rows: Row[] } {
  const sensors = new Map<string, Sensor>()
  const rows: Row[] = []
  for (const p of [...points].sort((a, b) => a.ts - b.ts)) {
    if (!Array.isArray(p.data)) continue
    const row: Row = { ts: p.ts }
    for (const v of p.data) {
      if (typeof v.value !== 'number' || !Number.isFinite(v.value)) continue
      const id = `${v.name}_${v.channel}`
      if (!sensors.has(id)) sensors.set(id, { id, label: v.name, unit: v.unit ?? '' })
      row[id] = v.value
    }
    if (Object.keys(row).length > 1) rows.push(row)
  }
  // Same sensor on several channels: say which channel each line is.
  const byName = new Map<string, number>()
  for (const s of sensors.values()) byName.set(s.label, (byName.get(s.label) ?? 0) + 1)
  for (const s of sensors.values()) if ((byName.get(s.label) ?? 0) > 1) s.label = `${s.label} (ch ${s.id.split('_').pop()})`
  return { sensors: [...sensors.values()], rows }
}
