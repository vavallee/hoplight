// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it, vi } from 'vitest'
import type { Permission } from '../../../../api/types'
import { buildCommands, filterCommands, gate, matchScore, type Command, type Gating, type PaletteContext } from './commands'

const all = (p: Permission[]) => (x: Permission) => p.includes(x)
const open: Gating = { can: all(['read', 'network:diagnose', 'repeater:admin']), tx: { busy: false, waitMs: 0 } }
const run = () => vi.fn()
const cmd = (o: Partial<Command> & { id: string; title: string }): Command => ({ group: 'This repeater', run: run(), ...o })

const ctx = (o: Partial<PaletteContext> = {}): PaletteContext => ({
  repeaterName: 'Maple Bluff RPT',
  views: [
    { id: 'links', label: 'Links' },
    { id: 'experiment', label: 'Experiment' },
    { id: 'manage', label: 'Manage' },
  ],
  hasAim: false,
  neighbours: [
    { key: 'a1', name: 'Quarry Gate RPT' },
    { key: 'b2', name: 'Hawk Point RPT' },
  ],
  repeaters: [
    { key: 'c3', name: 'Cedar Gap RPT' },
    { key: 'd4', name: 'Maple Bluff RPT' },
  ],
  currentKey: 'd4',
  canTrace: true,
  inFlight: false,
  go: { view: run(), select: run(), request: run(), copyKey: run(), markEvent: run(), linkTest: run(), openRepeater: run() },
  ...o,
})

describe('matchScore', () => {
  it('matches word starts and subsequences, best first, and rejects non-matches', () => {
    const a = matchScore('Request status', '', 'req')!
    const b = matchScore('Trace to Quarry Gate RPT', '', 'req')
    expect(a).toBeGreaterThan(0)
    expect(b).toBeNull()
    expect(matchScore('Request status', '', 'rs')!).toBeGreaterThan(0)
    expect(matchScore('Request status', '', 'status')!).toBeGreaterThan(matchScore('Request status', '', 'rs')!)
  })
  it('an empty query matches everything equally', () => {
    expect(matchScore('anything', '', '')).toBe(0)
  })
  it('keywords match too, case-insensitively', () => {
    expect(matchScore('Fetch neighbours', 'neighbor table', 'NEIGHBOR')).not.toBeNull()
  })
})

describe('gate', () => {
  it('a command needing a permission the user lacks is disabled and says which', () => {
    const e = gate(cmd({ id: 'x', title: 'Clock sync', perm: 'repeater:admin' }), { ...open, can: all(['read']) })
    expect(e.enabled).toBe(false)
    expect(e.reason).toBe('Requires the "repeater:admin" permission')
  })
  it('a transmitting command is disabled while the transmit queue is full, with the wait', () => {
    const e = gate(cmd({ id: 'x', title: 'Request status', perm: 'network:diagnose', transmits: true }), { ...open, tx: { busy: true, waitMs: 12_400 } })
    expect(e.enabled).toBe(false)
    expect(e.reason).toMatch(/transmit queue is full.*13 s/i)
  })
  it('a command that does not transmit ignores a full queue', () => {
    expect(gate(cmd({ id: 'x', title: 'Open Links' }), { ...open, tx: { busy: true, waitMs: 99_000 } }).enabled).toBe(true)
  })
  it('a command with its own unavailable reason is disabled with it', () => {
    const e = gate(cmd({ id: 'x', title: 'Trace', unavailable: 'The route is unknown' }), open)
    expect(e).toMatchObject({ enabled: false, reason: 'The route is unknown' })
  })
  it('a transmitting command with a short wait says it sends one packet', () => {
    expect(gate(cmd({ id: 'x', title: 'Request status', transmits: true }), open).note).toBe('sends one packet')
  })
  it('a transmitting command that will wait for its slot says so', () => {
    expect(gate(cmd({ id: 'x', title: 'Request status', transmits: true }), { ...open, tx: { busy: false, waitMs: 4000 } }).note).toBe('sends one packet, waits about 4 s for its slot')
  })
})

describe('buildCommands', () => {
  it('offers the repeater actions, each view, a row per neighbour and the other repeaters', () => {
    const titles = buildCommands(ctx()).map((c) => c.title)
    for (const t of ['Request status', 'Fetch neighbours', 'Clock sync', 'Mark event', 'Run a link test', 'Copy public key', 'Open Links', 'Open Experiment', 'Open Manage', 'Go to Quarry Gate RPT', 'Trace to Quarry Gate RPT', 'Trace to Hawk Point RPT', 'Switch to Cedar Gap RPT'])
      expect(titles).toContain(t)
  })
  it('does not offer to switch to the repeater already open', () => {
    expect(buildCommands(ctx()).map((c) => c.title)).not.toContain('Switch to Maple Bluff RPT')
  })
  it('offers aiming only when the aim view exists', () => {
    expect(buildCommands(ctx()).some((c) => /aim/i.test(c.title))).toBe(false)
    expect(buildCommands(ctx({ hasAim: true })).some((c) => c.title === 'Start aiming')).toBe(true)
  })
  it('permissions: reads need none, transmitting actions need network:diagnose, clock sync needs repeater:admin', () => {
    const cs = buildCommands(ctx())
    const by = (t: string) => cs.find((c) => c.title === t)!
    expect(by('Open Links').perm).toBeUndefined()
    expect(by('Request status')).toMatchObject({ perm: 'network:diagnose', transmits: true })
    expect(by('Fetch neighbours')).toMatchObject({ perm: 'network:diagnose', transmits: true })
    expect(by('Trace to Hawk Point RPT')).toMatchObject({ perm: 'network:diagnose', transmits: true })
    expect(by('Clock sync')).toMatchObject({ perm: 'repeater:admin', transmits: true })
    expect(by('Mark event').perm).toBe('network:diagnose')
    expect(by('Copy public key').transmits).toBeFalsy()
  })
  it('traces are unavailable when no neighbour path can be built', () => {
    const t = buildCommands(ctx({ canTrace: false })).find((c) => c.title === 'Trace to Hawk Point RPT')!
    expect(t.unavailable).toBeTruthy()
  })
  it('while a request to this repeater is on its way, transmitting commands are unavailable and others are not', () => {
    const cs = buildCommands(ctx({ inFlight: true }))
    expect(cs.find((c) => c.title === 'Request status')!.unavailable).toMatch(/already on its way/)
    expect(cs.find((c) => c.title === 'Clock sync')!.unavailable).toMatch(/already on its way/)
    expect(cs.find((c) => c.title === 'Trace to Hawk Point RPT')!.unavailable).toMatch(/already on its way/)
    expect(cs.find((c) => c.title === 'Copy public key')!.unavailable).toBeFalsy()
    expect(cs.find((c) => c.title === 'Open Links')!.unavailable).toBeFalsy()
  })
  it('running a command calls its handler with the right arguments', () => {
    const c = ctx()
    const cs = buildCommands(c)
    cs.find((x) => x.title === 'Open Manage')!.run()
    expect(c.go.view).toHaveBeenCalledWith('manage')
    cs.find((x) => x.title === 'Go to Hawk Point RPT')!.run()
    expect(c.go.select).toHaveBeenCalledWith('b2')
    cs.find((x) => x.title === 'Switch to Cedar Gap RPT')!.run()
    expect(c.go.openRepeater).toHaveBeenCalledWith('c3')
    cs.find((x) => x.title === 'Trace to Quarry Gate RPT')!.run()
    expect(c.go.request).toHaveBeenCalledWith('trace', 'a1')
    cs.find((x) => x.title === 'Request status')!.run()
    expect(c.go.request).toHaveBeenCalledWith('status')
  })
})

describe('filterCommands', () => {
  const cs = buildCommands(ctx())
  it('with no query lists the repeater actions first, then views, neighbours, repeaters', () => {
    const groups = filterCommands(cs, '', open).map((e) => e.cmd.group)
    expect(groups[0]).toBe('This repeater')
    const order = [...new Set(groups)]
    expect(order).toEqual(['This repeater', 'Views', 'Neighbours', 'Other repeaters'])
  })
  it('a query keeps only matches, best first', () => {
    const r = filterCommands(cs, 'hawk', open).map((e) => e.cmd.title)
    expect(r).toEqual(expect.arrayContaining(['Go to Hawk Point RPT', 'Trace to Hawk Point RPT']))
    expect(r).not.toContain('Go to Quarry Gate RPT')
  })
  it('disabled commands stay listed but come after enabled ones within a score', () => {
    const r = filterCommands(cs, 'trace', { ...open, can: all(['read']) })
    expect(r.length).toBeGreaterThan(0)
    expect(r.every((e) => !e.enabled)).toBe(true)
    expect(r[0]!.reason).toBe('Requires the "network:diagnose" permission')
  })
  it('returns nothing for a query that matches nothing', () => {
    expect(filterCommands(cs, 'zzzz', open)).toEqual([])
  })
})
