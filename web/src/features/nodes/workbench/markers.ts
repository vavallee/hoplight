// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { Marker, MarkerKind } from '../../../api/types'

export const MARKER_KINDS: MarkerKind[] = ['antenna', 'power', 'firmware', 'config', 'note']

/** Kind letter and line pattern: a marker is told apart without colour. */
export const KIND_STYLE: Record<MarkerKind, { letter: string; word: string; dash: string; hint: string }> = {
  antenna: { letter: 'A', word: 'antenna', dash: 'none', hint: 'Antenna moved, changed or re-aimed' },
  power: { letter: 'P', word: 'power', dash: '7 3', hint: 'Transmit power or supply changed' },
  firmware: { letter: 'F', word: 'firmware', dash: '2 3', hint: 'Firmware updated' },
  config: { letter: 'C', word: 'config', dash: '8 3 2 3', hint: 'Setting changed' },
  note: { letter: 'N', word: 'note', dash: '1 4', hint: 'Anything else' },
}

/** Time of a marker, Unix ms. */
export const markerAt = (m: Marker): number => Date.parse(m.at)

/** Short tag drawn on charts: the kind letter and the marker id, e.g. A12. The legend spells it out. */
export const markerTag = (m: Marker): string => `${KIND_STYLE[m.kind]?.letter ?? 'N'}${m.id}`

/** Markers inside [from, to], oldest first. */
export function markersIn(ms: Marker[], domain: [number, number]): Marker[] {
  return ms
    .filter((m) => markerAt(m) >= domain[0] && markerAt(m) <= domain[1])
    .sort((a, b) => markerAt(a) - markerAt(b))
}

const pad = (n: number) => String(n).padStart(2, '0')

/** Text for <input type="datetime-local"> from a time, in the browser's zone. */
export function toLocalInput(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** Time from <input type="datetime-local"> text; null when empty or not a time. */
export function fromLocalInput(s: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(s)
  if (!m) return null
  const t = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])).getTime()
  return Number.isFinite(t) ? t : null
}

export interface MarkerFormValues {
  label: string
  note: string
  at: string
}

/** Field errors for the marker form, using the server's limits (label 80 characters, note 1000 bytes). */
export function validateMarkerForm(v: MarkerFormValues): { label?: string; note?: string; at?: string } {
  const e: { label?: string; note?: string; at?: string } = {}
  const label = v.label.trim()
  if (!label) e.label = 'A label is required'
  else if ([...label].length > 80) e.label = 'At most 80 characters'
  if (new TextEncoder().encode(v.note).length > 1000) e.note = 'At most 1000 bytes'
  if (fromLocalInput(v.at) === null) e.at = 'Enter a valid time'
  return e
}
