// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { utf8ByteLength } from '../../../../lib/bytes'

// Command names, reply formats and ranges are those of the MeshCore repeater firmware,
// tag repeater-v1.19.0: src/helpers/CommonCLI.cpp (handleGetCmd, handleSetCmd, handleRegionCmd)
// and src/helpers/CommonRadioPrefs.cpp (get/set radio, tx, af, rxdelay, txdelay, direct.txdelay,
// agc.reset.interval, path.hash.mode). A reply to `get` is "> value"; a rejected `set` is an
// "Error..." line and leaves the value alone.

export type SettingId =
  | 'name' | 'radio' | 'tx' | 'repeat' | 'advert_interval' | 'flood_advert_interval' | 'flood_max'
  | 'af' | 'rxdelay' | 'txdelay' | 'direct_txdelay' | 'agc' | 'path_hash_mode'

export type SettingGroup = 'identity' | 'radio' | 'adverts' | 'forwarding' | 'timing'
export type Risk = 'radio' | 'repeat'

/** Values are canonical strings so a form can edit them and a diff can compare them. */
export type SettingValues = Partial<Record<string, string>>

export interface SettingDef {
  id: SettingId
  label: string
  group: SettingGroup
  unit?: string
  help: string
  getCommand: string
  /** Canonical value from a `get` reply, null when the reply is not a value. */
  parse: (reply: string) => string | null
  /** An operator-facing message, null when the value is acceptable to the firmware. */
  validate: (value: string) => string | null
  setCommand: (value: string) => string
  /** 'number' fields compare numerically (1 and 1.0 are the same). */
  kind: 'text' | 'number' | 'onoff' | 'radio'
  risk?: Risk
}

export const GROUP_LABEL: Record<SettingGroup, string> = {
  identity: 'Identity',
  radio: 'Radio',
  adverts: 'Adverts',
  forwarding: 'Forwarding',
  timing: 'Timing',
}

const ERROR_START = /^(unknown|\?\?|err|\(err|\(empty|no extra|null)/i

/** The value in a `get` reply, or null when the reply is an error, unknown command or empty. */
export function parseReply(reply: string): string | null {
  const t = reply.trim()
  if (t === '' || (t !== '>' && !t.startsWith('>') && ERROR_START.test(t))) return null
  if (!t.startsWith('>')) return null
  return t.slice(1).trim()
}

/** Replies of `region list allowed|denied`: "a,b,c" or "-none-". */
export function parseRegions(reply: string): string[] | null {
  const t = reply.trim()
  if (t === '-none-') return []
  if (t === '' || /^(unknown|err|\?\?)/i.test(t) || t.includes(' ')) return null
  return t.split(',').filter(Boolean)
}

const NUM = /^[+-]?(\d+\.?\d*|\.\d+)$/
const isNum = (s: string) => NUM.test(s.trim())
/** Plain decimal text for a number: 1.0 -> "1", 0.50 -> "0.5". */
export const canon = (s: string): string => (isNum(s) ? String(Number(s)) : s.trim())

const numberDef = (id: SettingId, label: string, group: SettingGroup, getCommand: string, setName: string, lo: number, hi: number, help: string, extra: Partial<SettingDef> & { whole?: boolean; allowZero?: boolean; min?: number; rangeText?: string } = {}): SettingDef => ({
  id,
  label,
  group,
  help,
  getCommand,
  kind: 'number',
  parse: (r) => {
    const v = parseReply(r)
    return v !== null && isNum(v) && (!extra.whole || Number.isInteger(Number(v))) ? canon(v) : null
  },
  validate: (v) => {
    if (!isNum(v)) return 'Enter a number.'
    const n = Number(v)
    if (extra.whole && !Number.isInteger(n)) return 'Enter a whole number.'
    if (extra.allowZero && n === 0) return null
    const floor = extra.min ?? lo
    if (n < floor || n > hi) return extra.rangeText ?? `Use a value from ${lo} to ${hi}.`
    return null
  },
  setCommand: (v) => `set ${setName} ${canon(v)}`,
  unit: extra.unit,
  risk: extra.risk,
})

export function parseRadio(value: string): { freq: string; bw: string; sf: string; cr: string } | null {
  const p = value.split(',').map((s) => s.trim())
  if (p.length !== 4) return null
  return { freq: p[0], bw: p[1], sf: p[2], cr: p[3] }
}

const RADIO: SettingDef = {
  id: 'radio',
  label: 'Radio (frequency, bandwidth, SF, CR)',
  group: 'radio',
  help: 'Applied by the repeater at its next reboot. Every node that should hear it must use the same four values.',
  getCommand: 'get radio',
  kind: 'radio',
  risk: 'radio',
  parse: (r) => {
    const v = parseReply(r)
    const p = v === null ? null : parseRadio(v)
    return p && [p.freq, p.bw, p.sf, p.cr].every(isNum) ? [p.freq, p.bw, p.sf, p.cr].map(canon).join(',') : null
  },
  validate: (v) => {
    const p = parseRadio(v)
    if (!p) return 'Enter four values: frequency, bandwidth, spreading factor, coding rate.'
    const [f, bw, sf, cr] = [p.freq, p.bw, p.sf, p.cr].map((s) => (isNum(s) ? Number(s) : NaN))
    if (!(f >= 150 && f <= 2500)) return 'Frequency must be 150 to 2500 MHz.'
    if (!(bw >= 7 && bw <= 500)) return 'Bandwidth must be 7 to 500 kHz.'
    if (!(Number.isInteger(sf) && sf >= 5 && sf <= 12)) return 'Spreading factor must be a whole number from 5 to 12.'
    if (!(Number.isInteger(cr) && cr >= 5 && cr <= 8)) return 'Coding rate must be a whole number from 5 to 8 (4/5 to 4/8).'
    return null
  },
  setCommand: (v) => `set radio ${v.split(',').map(canon).join(',')}`,
}

const NAME_BAD = /[[\]\\:,?*]/

export const SETTINGS: SettingDef[] = [
  {
    id: 'name',
    label: 'Name',
    group: 'identity',
    help: 'Shown in adverts. Other nodes learn the new name from the next advert.',
    getCommand: 'get name',
    kind: 'text',
    parse: (r) => parseReply(r),
    validate: (v) => {
      if (v.trim() === '') return 'The name cannot be empty.'
      if (NAME_BAD.test(v)) return 'These characters are not allowed: [ ] \\ : , ? *'
      if (utf8ByteLength(v) > 31) return 'At most 31 bytes (accented letters take two).'
      return null
    },
    setCommand: (v) => `set name ${v}`,
  },
  RADIO,
  numberDef('tx', 'Transmit power', 'radio', 'get tx', 'tx', -9, 30, 'Lower power shortens reach; the board limits the real maximum.', { whole: true, unit: 'dBm', rangeText: 'Use a value from -9 to 30 dBm.' }),
  {
    id: 'repeat',
    label: 'Repeat (forward packets)',
    group: 'forwarding',
    help: 'Off keeps the node answering you but stops it forwarding other nodes’ packets.',
    getCommand: 'get repeat',
    kind: 'onoff',
    risk: 'repeat',
    parse: (r) => {
      const v = parseReply(r)
      return v === 'on' || v === 'off' ? v : null
    },
    validate: (v) => (v === 'on' || v === 'off' ? null : 'Choose on or off.'),
    setCommand: (v) => `set repeat ${v}`,
  },
  numberDef('advert_interval', 'Advert interval (zero hop)', 'adverts', 'get advert.interval', 'advert.interval', 60, 240, '0 turns it off.', { whole: true, allowZero: true, unit: 'min', rangeText: 'Use 0 (off) or 60 to 240 minutes.' }),
  numberDef('flood_advert_interval', 'Flood advert interval', 'adverts', 'get flood.advert.interval', 'flood.advert.interval', 3, 168, '0 turns it off.', { whole: true, allowZero: true, unit: 'h', rangeText: 'Use 0 (off) or 3 to 168 hours.' }),
  numberDef('flood_max', 'Flood max hops', 'forwarding', 'get flood.max', 'flood.max', 0, 64, 'Flood packets that already crossed this many repeaters are not forwarded.', { whole: true, unit: 'hops' }),
  numberDef('af', 'Airtime factor', 'timing', 'get af', 'af', 0, 9, 'After each transmission the repeater stays quiet for this many times its airtime (duty cycle = 1 / (af + 1)).', { rangeText: 'Use a value from 0 to 9.' }),
  numberDef('rxdelay', 'Receive delay', 'timing', 'get rxdelay', 'rxdelay', 0, 20, 'Delays forwarding of weak packets so a stronger copy can win.', { rangeText: 'Use a value from 0 to 20.' }),
  numberDef('txdelay', 'Flood transmit delay', 'timing', 'get txdelay', 'txdelay', 0, 2, 'Random delay factor before forwarding a flood packet.', { rangeText: 'Use a value from 0 to 2.' }),
  numberDef('direct_txdelay', 'Direct transmit delay', 'timing', 'get direct.txdelay', 'direct.txdelay', 0, 2, 'Random delay factor before forwarding a direct packet.', { rangeText: 'Use a value from 0 to 2.' }),
  numberDef('agc', 'AGC reset interval', 'timing', 'get agc.reset.interval', 'agc.reset.interval', 0, 1020, 'Seconds between receiver gain resets; the repeater rounds the value. 0 turns it off.', { whole: true, unit: 's', rangeText: 'Use a value from 0 to 1020 seconds.' }),
  numberDef('path_hash_mode', 'Path hash mode', 'forwarding', 'get path.hash.mode', 'path.hash.mode', 0, 2, 'Size of the hashes this repeater writes into the paths of packets it originates: mode + 1 bytes.', { whole: true, rangeText: 'Use 0, 1 or 2.' }),
]

export const REGION_COMMANDS = { allowed: 'region list allowed', denied: 'region list denied' } as const

export const settingById = (id: string): SettingDef | undefined => SETTINGS.find((s) => s.id === id)

const same = (d: SettingDef, a: string, b: string): boolean => {
  if (d.kind === 'radio') return a.split(',').map(canon).join(',') === b.split(',').map(canon).join(',')
  if (d.kind === 'number') return canon(a) === canon(b)
  return a.trim() === b.trim()
}

export interface Change {
  id: SettingId
  label: string
  from: string
  to: string
  command: string
  risk?: Risk
}

/** Changes between what was read and what is typed, in the order of SETTINGS. A setting that was never read is skipped. */
export function diffSettings(current: SettingValues, edited: SettingValues): Change[] {
  const out: Change[] = []
  for (const d of SETTINGS) {
    const from = current[d.id]
    const to = edited[d.id]
    if (from === undefined || to === undefined || same(d, from, to)) continue
    out.push({ id: d.id, label: d.label, from, to, command: d.setCommand(to), risk: d.risk })
  }
  return out
}

export interface Warning {
  id: Risk
  severity: 'cutoff'
  text: string
}

export interface Plan {
  changes: Change[]
  commands: string[]
  warnings: Warning[]
  needsReboot: boolean
  /** Text the operator must type before applying; null when nothing can cut the repeater off. */
  confirmText: string | null
}

export function buildPlan(changes: Change[]): Plan {
  const warnings: Warning[] = []
  const radio = changes.find((c) => c.id === 'radio')
  if (radio) {
    warnings.push({
      id: 'radio',
      severity: 'cutoff',
      text: `Radio parameters change from ${radio.from} to ${radio.to}. The repeater switches at its next reboot. If its neighbours and my radio do not use the same values, it leaves the mesh and cannot be reached to undo this.`,
    })
  }
  const rep = changes.find((c) => c.id === 'repeat' && c.to === 'off')
  if (rep) warnings.push({ id: 'repeat', severity: 'cutoff', text: 'Repeat off: this repeater stops forwarding other nodes’ packets. Nodes that reach the mesh only through it lose their route.' })
  return { changes, commands: changes.map((c) => c.command), warnings, needsReboot: !!radio, confirmText: radio ? 'apply radio' : rep ? 'apply repeat off' : null }
}

export interface ReadBack {
  ok: boolean
  /** What the repeater reported; null when it did not answer with a value. */
  reported: string | null
}

export function readBack(d: SettingDef, wanted: string, reply: string): ReadBack {
  const got = d.parse(reply)
  return { ok: got !== null && same(d, got, wanted), reported: got }
}
