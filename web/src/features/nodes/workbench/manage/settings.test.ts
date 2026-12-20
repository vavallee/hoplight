// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { SETTINGS, buildPlan, diffSettings, parseRegions, parseReply, readBack, settingById, type SettingValues } from './settings'

const def = (id: string) => settingById(id)!

describe('parseReply', () => {
  it('strips the "> " the firmware puts before a value', () => {
    expect(parseReply('> 22')).toBe('22')
    expect(parseReply('>  Maple Bluff RPT ')).toBe('Maple Bluff RPT')
  })
  it('gives an empty string for a value that is empty', () => {
    expect(parseReply('> ')).toBe('')
    expect(parseReply('>')).toBe('')
  })
  it('refuses error and unknown-command replies', () => {
    expect(parseReply('Unknown command')).toBeNull()
    expect(parseReply('??: bogus')).toBeNull()
    expect(parseReply('unknown config: x')).toBeNull()
    expect(parseReply('ERROR: Power management not supported')).toBeNull()
    expect(parseReply('Error: unsupported')).toBeNull()
    expect(parseReply('(empty reply)')).toBeNull()
    expect(parseReply('')).toBeNull()
  })
})

describe('parsers, one per setting, from replies in the firmware format', () => {
  it('radio', () => {
    expect(def('radio').parse('> 910.525,62.5,7,5')).toBe('910.525,62.5,7,5')
    expect(def('radio').parse('> 869.525,250,11,5')).toBe('869.525,250,11,5')
    expect(def('radio').parse('> 910.5,62.5,7')).toBeNull()
    expect(def('radio').parse('> a,b,c,d')).toBeNull()
  })
  it('name keeps spaces inside', () => expect(def('name').parse('> Maple Bluff RPT')).toBe('Maple Bluff RPT'))
  it('tx', () => {
    expect(def('tx').parse('> 22')).toBe('22')
    expect(def('tx').parse('> -3')).toBe('-3')
    expect(def('tx').parse('> x')).toBeNull()
  })
  it('repeat is on or off', () => {
    expect(def('repeat').parse('> on')).toBe('on')
    expect(def('repeat').parse('> off')).toBe('off')
    expect(def('repeat').parse('> maybe')).toBeNull()
  })
  it('intervals and counts', () => {
    expect(def('advert_interval').parse('> 120')).toBe('120')
    expect(def('flood_advert_interval').parse('> 12')).toBe('12')
    expect(def('flood_max').parse('> 64')).toBe('64')
    expect(def('agc').parse('> 0')).toBe('0')
    expect(def('path_hash_mode').parse('> 1')).toBe('1')
    expect(def('flood_max').parse('> 1.5')).toBeNull()
  })
  it('delays and airtime factor', () => {
    expect(def('rxdelay').parse('> 0.0')).toBe('0')
    expect(def('txdelay').parse('> 0.5')).toBe('0.5')
    expect(def('direct_txdelay').parse('> 0.2')).toBe('0.2')
    expect(def('af').parse('> 1.0')).toBe('1')
    expect(def('af').parse('> nan')).toBeNull()
  })
})

describe('regions', () => {
  it('parses a list and the empty marker', () => {
    expect(parseRegions('*,north,south')).toEqual(['*', 'north', 'south'])
    expect(parseRegions('-none-')).toEqual([])
    expect(parseRegions('Err - use \'allowed\' or \'denied\'')).toBeNull()
    expect(parseRegions('Unknown command')).toBeNull()
  })
})

describe('validation follows the firmware ranges', () => {
  const bad = (id: string, v: string) => def(id).validate(v)
  it('radio: frequency 150-2500, bandwidth 7-500, SF 5-12, CR 5-8', () => {
    expect(bad('radio', '910.525,62.5,7,5')).toBeNull()
    expect(bad('radio', '100,62.5,7,5')).toMatch(/frequency/i)
    expect(bad('radio', '910,6,7,5')).toMatch(/bandwidth/i)
    expect(bad('radio', '910,62.5,13,5')).toMatch(/spreading factor/i)
    expect(bad('radio', '910,62.5,7,9')).toMatch(/coding rate/i)
    expect(bad('radio', '910,62.5,7.5,5')).toMatch(/spreading factor/i)
    expect(bad('radio', '910,62.5,7')).toMatch(/four/i)
  })
  it('tx -9 to 30 whole dBm', () => {
    expect(bad('tx', '17')).toBeNull()
    expect(bad('tx', '31')).toMatch(/-9 to 30/)
    expect(bad('tx', '-10')).toMatch(/-9 to 30/)
    expect(bad('tx', '1.5')).toMatch(/whole/)
    expect(bad('tx', '')).toMatch(/number/)
  })
  it('name: no [ ] \\ : , ? * and at most 31 bytes', () => {
    expect(bad('name', 'Pine Hill RPT')).toBeNull()
    expect(bad('name', 'a:b')).toMatch(/not allowed/)
    expect(bad('name', 'x'.repeat(32))).toMatch(/31/)
    expect(bad('name', 'é'.repeat(16))).toMatch(/31/)
    expect(bad('name', '')).toMatch(/empty/i)
  })
  it('advert interval: 0 or 60-240 minutes', () => {
    expect(bad('advert_interval', '0')).toBeNull()
    expect(bad('advert_interval', '60')).toBeNull()
    expect(bad('advert_interval', '30')).toMatch(/60/)
    expect(bad('advert_interval', '241')).toMatch(/240/)
  })
  it('flood advert interval: 0 or 3-168 hours', () => {
    expect(bad('flood_advert_interval', '0')).toBeNull()
    expect(bad('flood_advert_interval', '2')).toMatch(/3/)
    expect(bad('flood_advert_interval', '169')).toMatch(/168/)
  })
  it('flood max 0-64, delays, af, agc, hash mode', () => {
    expect(bad('flood_max', '64')).toBeNull()
    expect(bad('flood_max', '65')).toMatch(/0 to 64/)
    expect(bad('rxdelay', '20')).toBeNull()
    expect(bad('rxdelay', '21')).toMatch(/0 to 20/)
    expect(bad('txdelay', '2.1')).toMatch(/0 to 2/)
    expect(bad('direct_txdelay', '-0.1')).toMatch(/0 to 2/)
    expect(bad('af', '9')).toBeNull()
    expect(bad('af', '9.5')).toMatch(/0 to 9/)
    expect(bad('agc', '1020')).toBeNull()
    expect(bad('agc', '1021')).toMatch(/0 to 1020/)
    expect(bad('path_hash_mode', '2')).toBeNull()
    expect(bad('path_hash_mode', '3')).toMatch(/0, 1 or 2/)
    expect(bad('repeat', 'maybe')).toMatch(/on or off/)
  })
})

describe('set commands, exactly as the firmware reads them', () => {
  it.each([
    ['radio', '915.5,250,9,5', 'set radio 915.5,250,9,5'],
    ['tx', '17', 'set tx 17'],
    ['name', 'Pine Hill RPT', 'set name Pine Hill RPT'],
    ['repeat', 'off', 'set repeat off'],
    ['advert_interval', '120', 'set advert.interval 120'],
    ['flood_advert_interval', '12', 'set flood.advert.interval 12'],
    ['flood_max', '8', 'set flood.max 8'],
    ['af', '1.5', 'set af 1.5'],
    ['rxdelay', '2', 'set rxdelay 2'],
    ['txdelay', '0.5', 'set txdelay 0.5'],
    ['direct_txdelay', '0.2', 'set direct.txdelay 0.2'],
    ['agc', '60', 'set agc.reset.interval 60'],
    ['path_hash_mode', '1', 'set path.hash.mode 1'],
  ])('%s', (id, v, cmd) => expect(def(id).setCommand(v)).toBe(cmd))
  it('get commands are the ones the brief lists', () => {
    expect(SETTINGS.map((s) => s.getCommand)).toEqual([
      'get name', 'get radio', 'get tx', 'get repeat', 'get advert.interval', 'get flood.advert.interval', 'get flood.max',
      'get af', 'get rxdelay', 'get txdelay', 'get direct.txdelay', 'get agc.reset.interval', 'get path.hash.mode',
    ])
  })
})

const base: SettingValues = { name: 'Maple Bluff RPT', radio: '910.525,62.5,7,5', tx: '22', repeat: 'on', flood_max: '64', af: '1' }

describe('diff', () => {
  it('lists only what changed, with old, new and the command', () => {
    const d = diffSettings(base, { ...base, tx: '17', flood_max: '8' })
    expect(d.map((c) => [c.id, c.from, c.to, c.command])).toEqual([
      ['tx', '22', '17', 'set tx 17'],
      ['flood_max', '64', '8', 'set flood.max 8'],
    ])
  })
  it('compares numbers as numbers: 1.0 equals 1', () => {
    expect(diffSettings(base, { ...base, af: '1.0', tx: '22.0', radio: '910.5250,62.50,7,5' })).toEqual([])
  })
  it('ignores a setting that was never read', () => {
    expect(diffSettings({ tx: '22' }, { tx: '22', flood_max: '8' })).toEqual([])
  })
  it('keeps the order of the settings table', () => {
    const d = diffSettings(base, { ...base, flood_max: '8', name: 'Pine Hill RPT' })
    expect(d.map((c) => c.id)).toEqual(['name', 'flood_max'])
  })
})

describe('plan and warnings', () => {
  it('radio change can cut the repeater off and needs a reboot', () => {
    const p = buildPlan(diffSettings(base, { ...base, radio: '915,250,9,5' }))
    expect(p.warnings.map((w) => w.id)).toContain('radio')
    expect(p.warnings.find((w) => w.id === 'radio')?.severity).toBe('cutoff')
    expect(p.needsReboot).toBe(true)
    expect(p.confirmText).toBe('apply radio')
  })
  it('repeat off is flagged, repeat on is not', () => {
    expect(buildPlan(diffSettings(base, { ...base, repeat: 'off' })).warnings.map((w) => w.id)).toContain('repeat')
    expect(buildPlan(diffSettings({ ...base, repeat: 'off' }, { ...base, repeat: 'on' })).warnings.map((w) => w.id)).not.toContain('repeat')
  })
  it('an ordinary change has no warning and no typed confirmation', () => {
    const p = buildPlan(diffSettings(base, { ...base, flood_max: '8' }))
    expect(p.warnings).toEqual([])
    expect(p.needsReboot).toBe(false)
    expect(p.confirmText).toBeNull()
    expect(p.commands).toEqual(['set flood.max 8'])
  })
})

describe('read-back after apply', () => {
  it('says confirmed when the repeater reports the value', () => {
    expect(readBack(def('tx'), '17', '> 17')).toEqual({ ok: true, reported: '17' })
    expect(readBack(def('af'), '1.5', '> 1.5')).toEqual({ ok: true, reported: '1.5' })
  })
  it('reports what the repeater says when it differs', () => {
    expect(readBack(def('tx'), '17', '> 22')).toEqual({ ok: false, reported: '22' })
    expect(readBack(def('tx'), '17', 'Unknown command')).toEqual({ ok: false, reported: null })
  })
})
