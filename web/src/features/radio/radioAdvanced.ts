// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { AllowedRepeatRange, RadioAdvanced, RadioAdvancedPatch } from '../../api/types'

const mhz = (khz: number) => (khz / 1000).toFixed(3)

/** "902.000-928.000 MHz, 869.495 MHz" */
export function formatRanges(ranges: AllowedRepeatRange[]): string {
  return ranges.map((r) => (r.low_khz === r.high_khz ? mhz(r.low_khz) : `${mhz(r.low_khz)}-${mhz(r.high_khz)}`)).join(', ') + ' MHz'
}

/**
 * Why client repeat cannot be used at this frequency, if the radio's list of
 * allowed ranges says so. No list (older firmware, request failed) means no
 * opinion: the radio itself decides.
 */
export function repeatFreqError(ranges: AllowedRepeatRange[] | undefined, freqMHz: string, repeat: boolean): string | undefined {
  if (!repeat || !ranges || ranges.length === 0) return undefined
  const khz = Math.round(Number(freqMHz) * 1000)
  if (Number.isNaN(khz) || ranges.some((r) => khz >= r.low_khz && khz <= r.high_khz)) return undefined
  return `Client repeat is not allowed at ${mhz(khz)} MHz; this firmware allows ${formatRanges(ranges)}`
}

export const AUTOADD_BITS = [
  { bit: 0x01, label: 'Overwrite the oldest non-favourite when full' },
  { bit: 0x02, label: 'Companions' },
  { bit: 0x04, label: 'Repeaters' },
  { bit: 0x08, label: 'Room servers' },
  { bit: 0x10, label: 'Sensors' },
]

export interface AdvancedForm {
  rx_delay_base: string
  airtime_factor: string
  autoadd_config: number
  autoadd_max_hops: string
  default_flood_scope: string
}

/** Null until the radio has reported tuning and auto-add values. */
export function advancedFormFrom(a: RadioAdvanced | undefined): AdvancedForm | null {
  if (!a?.tuning || !a.autoadd) return null
  return {
    rx_delay_base: String(a.tuning.rx_delay_base),
    airtime_factor: String(a.tuning.airtime_factor),
    autoadd_config: a.autoadd.config,
    autoadd_max_hops: String(a.autoadd.max_hops),
    default_flood_scope: a.default_flood_scope ?? '',
  }
}

const num = (s: string) => (s.trim() === '' ? NaN : Number(s))

export function advancedErrors(f: AdvancedForm): Partial<Record<keyof AdvancedForm, string>> {
  const e: Partial<Record<keyof AdvancedForm, string>> = {}
  for (const k of ['rx_delay_base', 'airtime_factor'] as const) {
    const v = num(f[k])
    if (!(v >= 0 && v <= 1000)) e[k] = '0..1000'
  }
  const hops = num(f.autoadd_max_hops)
  if (!Number.isInteger(hops) || hops < 0 || hops > 64) e.autoadd_max_hops = 'Whole number 0..64'
  if (f.default_flood_scope !== '' && f.default_flood_scope.trim() === '') e.default_flood_scope = 'Empty to clear, not spaces'
  else if (new TextEncoder().encode(f.default_flood_scope.trim()).length > 30) e.default_flood_scope = 'At most 30 bytes'
  return e
}

/** Only the fields that differ from what the radio reported. */
export function advancedDiff(base: AdvancedForm, f: AdvancedForm): RadioAdvancedPatch {
  const p: RadioAdvancedPatch = {}
  if (num(f.rx_delay_base) !== num(base.rx_delay_base)) p.rx_delay_base = num(f.rx_delay_base)
  if (num(f.airtime_factor) !== num(base.airtime_factor)) p.airtime_factor = num(f.airtime_factor)
  if (f.autoadd_config !== base.autoadd_config) p.autoadd_config = f.autoadd_config
  if (num(f.autoadd_max_hops) !== num(base.autoadd_max_hops)) p.autoadd_max_hops = num(f.autoadd_max_hops)
  if (f.default_flood_scope.trim() !== base.default_flood_scope.trim()) p.default_flood_scope = f.default_flood_scope.trim()
  return p
}
