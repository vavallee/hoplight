// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { Marker } from '../../../api/types'
import { fromLocalInput, KIND_STYLE, markerAt, markerTag, markersIn, toLocalInput, validateMarkerForm } from './markers'

const mk = (id: number, at: string, kind: Marker['kind'] = 'antenna', label = 'x'): Marker => ({ id, public_key: 'ab', at, kind, label, note: '', created_by: null, created_at: at })

describe('marker helpers', () => {
  it('reads the time of a marker in ms', () => {
    expect(markerAt(mk(1, '2026-12-01T14:00:00Z'))).toBe(Date.UTC(2026, 11, 1, 14))
  })
  it('tags a marker with its kind letter and id, so a chart label names the kind without colour', () => {
    expect(markerTag(mk(12, '2026-12-01T00:00:00Z', 'antenna'))).toBe('A12')
    expect(markerTag(mk(3, '2026-12-01T00:00:00Z', 'power'))).toBe('P3')
    expect(markerTag(mk(4, '2026-12-01T00:00:00Z', 'firmware'))).toBe('F4')
    expect(markerTag(mk(5, '2026-12-01T00:00:00Z', 'config'))).toBe('C5')
    expect(markerTag(mk(6, '2026-12-01T00:00:00Z', 'note'))).toBe('N6')
  })
  it('gives every kind its own line pattern', () => {
    const dashes = Object.values(KIND_STYLE).map((s) => s.dash)
    expect(new Set(dashes).size).toBe(dashes.length)
  })
  it('keeps the markers inside a domain, oldest first', () => {
    const ms = [mk(2, '2026-12-03T00:00:00Z'), mk(1, '2026-12-01T00:00:00Z'), mk(3, '2026-12-09T00:00:00Z')]
    const dom: [number, number] = [Date.UTC(2026, 11, 1), Date.UTC(2026, 11, 5)]
    expect(markersIn(ms, dom).map((m) => m.id)).toEqual([1, 2])
  })
})

describe('local date-time input', () => {
  it('round-trips a time through the datetime-local text', () => {
    const t = new Date(2026, 11, 1, 14, 5).getTime()
    expect(toLocalInput(t)).toBe('2026-12-01T14:05')
    expect(fromLocalInput('2026-12-01T14:05')).toBe(t)
    expect(fromLocalInput('')).toBeNull()
    expect(fromLocalInput('nonsense')).toBeNull()
  })
})

describe('validateMarkerForm', () => {
  it('requires a label of at most 80 characters', () => {
    expect(validateMarkerForm({ label: '  ', note: '', at: '2026-12-01T14:05' }).label).toMatch(/required/i)
    expect(validateMarkerForm({ label: 'x'.repeat(81), note: '', at: '2026-12-01T14:05' }).label).toMatch(/80/)
    expect(validateMarkerForm({ label: 'Moved the antenna', note: '', at: '2026-12-01T14:05' })).toEqual({})
  })
  it('limits the note to 1000 bytes and needs a valid time', () => {
    expect(validateMarkerForm({ label: 'a', note: 'é'.repeat(501), at: '2026-12-01T14:05' }).note).toMatch(/1000/)
    expect(validateMarkerForm({ label: 'a', note: '', at: '' }).at).toMatch(/time/i)
  })
})
