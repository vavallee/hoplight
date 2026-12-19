// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

/** What the radio accepts (see the radio config handler): 150-2500 MHz, SF5-12, CR 4/5-4/8. */
export const FREQ_KHZ_MIN = 150000
export const FREQ_KHZ_MAX = 2500000
export const BANDWIDTHS_HZ = [7800, 10400, 15600, 20800, 31250, 41700, 62500, 125000, 250000, 500000]

export interface RadioPreset {
  id: string
  name: string
  freq_khz: number
  bandwidth_hz: number
  sf: number
  cr: number
}

/**
 * The suggested settings the MeshCore app offers, from the list it fetches at
 * https://api.meshcore.nz/api/v1/config (see docs/radio_presets.md in the
 * MeshCore repository). Regions with identical numbers share one entry. Every
 * node on a mesh must share freq/BW/SF/CR, so check what your local community
 * uses before switching.
 */
export const RADIO_PRESETS: RadioPreset[] = [
  { id: 'eu-narrow', name: 'EU/UK, Switzerland Narrow', freq_khz: 869618, bandwidth_hz: 62500, sf: 8, cr: 8 },
  { id: 'eu-sf7-cr5', name: 'Netherlands, Hungary, Slovakia', freq_khz: 869618, bandwidth_hz: 62500, sf: 7, cr: 5 },
  { id: 'pt-868', name: 'Portugal 868', freq_khz: 869618, bandwidth_hz: 62500, sf: 7, cr: 6 },
  { id: 'cz-narrow', name: 'Czech Republic Narrow', freq_khz: 869432, bandwidth_hz: 62500, sf: 7, cr: 5 },
  { id: 'eu-long', name: 'EU/UK Long Range (deprecated)', freq_khz: 869525, bandwidth_hz: 250000, sf: 11, cr: 5 },
  { id: 'eu-medium', name: 'EU/UK Medium Range', freq_khz: 869525, bandwidth_hz: 250000, sf: 10, cr: 5 },
  { id: 'eu-433-narrow', name: 'EU 433 MHz Narrow', freq_khz: 433650, bandwidth_hz: 62500, sf: 8, cr: 8 },
  { id: 'eu-433-long', name: 'EU 433 MHz Long Range', freq_khz: 433650, bandwidth_hz: 250000, sf: 11, cr: 5 },
  { id: 'pt-433', name: 'Portugal 433', freq_khz: 433375, bandwidth_hz: 62500, sf: 9, cr: 6 },
  { id: 'us-narrow', name: 'USA/Canada Narrow', freq_khz: 910525, bandwidth_hz: 62500, sf: 7, cr: 5 },
  { id: 'us-socal', name: 'USA Southern California', freq_khz: 927875, bandwidth_hz: 62500, sf: 7, cr: 5 },
  { id: 'costa-rica', name: 'Costa Rica', freq_khz: 910525, bandwidth_hz: 125000, sf: 11, cr: 5 },
  { id: 'brazil', name: 'Brazil, Australia SA/WA', freq_khz: 923125, bandwidth_hz: 62500, sf: 8, cr: 8 },
  { id: 'au-qld', name: 'Australia QLD', freq_khz: 923125, bandwidth_hz: 62500, sf: 8, cr: 5 },
  { id: 'au', name: 'Australia', freq_khz: 915800, bandwidth_hz: 250000, sf: 10, cr: 5 },
  { id: 'au-mid', name: 'Australia Mid', freq_khz: 915075, bandwidth_hz: 125000, sf: 9, cr: 5 },
  { id: 'au-narrow', name: 'Australia Narrow', freq_khz: 916575, bandwidth_hz: 62500, sf: 7, cr: 7 },
  { id: 'nz-narrow', name: 'New Zealand Narrow', freq_khz: 917375, bandwidth_hz: 62500, sf: 7, cr: 5 },
  { id: 'nz', name: 'New Zealand (Gisborne)', freq_khz: 917375, bandwidth_hz: 250000, sf: 11, cr: 5 },
  { id: 'thailand', name: 'Thailand', freq_khz: 921000, bandwidth_hz: 62500, sf: 7, cr: 5 },
  { id: 'vietnam-narrow', name: 'Vietnam Narrow', freq_khz: 920250, bandwidth_hz: 62500, sf: 8, cr: 5 },
]

/** The label in the preset menu, with the numbers it sets. */
export function presetLabel(p: RadioPreset): string {
  return `${p.name} (${(p.freq_khz / 1000).toFixed(3)} MHz, ${p.bandwidth_hz / 1000} kHz, SF${p.sf}, CR${p.cr})`
}
