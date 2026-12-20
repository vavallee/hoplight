// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { Permission } from '../../../../api/types'
import { missingPermissionText } from '../../../../auth/permissions'

export type CommandGroup = 'This repeater' | 'Views' | 'Neighbours' | 'Other repeaters'
export const GROUP_ORDER: CommandGroup[] = ['This repeater', 'Views', 'Neighbours', 'Other repeaters']

export interface Command {
  id: string
  group: CommandGroup
  title: string
  /** Extra words the query can match, not shown. */
  keywords?: string
  /** Permission the action needs; the command is listed but disabled without it. */
  perm?: Permission
  /** Sends a packet over the mesh, so it waits for its slot and is refused while the queue is full. */
  transmits?: boolean
  /** Why this command cannot run right now whatever the user's permissions, or null/undefined. */
  unavailable?: string | null
  run: () => void
}

/** What decides whether a command may run now. `tx` is null while the transmit state is unknown. */
export interface Gating {
  can: (p: Permission) => boolean
  tx: { busy: boolean; waitMs: number } | null
}

export interface Entry {
  cmd: Command
  enabled: boolean
  /** Why it is disabled. */
  reason: string | null
  /** A short note shown beside an enabled command ("sends one packet"). */
  note: string | null
}

const secs = (ms: number) => Math.ceil(ms / 1000)

/** Whether a command may run now, and what to say about it. */
export function gate(cmd: Command, g: Gating): Entry {
  const off = (reason: string): Entry => ({ cmd, enabled: false, reason, note: null })
  if (cmd.perm && !g.can(cmd.perm)) return off(missingPermissionText(cmd.perm))
  if (cmd.unavailable) return off(cmd.unavailable)
  if (cmd.transmits && g.tx?.busy) return off(`The transmit queue is full; a request made now would wait about ${secs(g.tx.waitMs)} s and be refused. Try again shortly.`)
  if (cmd.transmits) {
    const w = g.tx?.waitMs ?? 0
    return { cmd, enabled: true, reason: null, note: w > 2000 ? `sends one packet, waits about ${secs(w)} s for its slot` : 'sends one packet' }
  }
  return { cmd, enabled: true, reason: null, note: null }
}

const norm = (s: string) => s.toLowerCase()
const initials = (s: string) => s.split(/[^a-z0-9]+/).filter(Boolean).map((w) => w[0]).join('')

/**
 * How well a query matches a title (and hidden keywords): null for no match,
 * 0 for an empty query. Every space-separated word of the query must match as
 * a piece of the text (earlier and at a word start scores more) or as the
 * initials of consecutive words ("rs" for "Request status").
 */
export function matchScore(title: string, keywords: string, query: string): number | null {
  const words = norm(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return 0
  const t = norm(title)
  const hay = `${t} ${norm(keywords)}`
  const ini = initials(t)
  let total = 0
  for (const w of words) {
    const i = hay.indexOf(w)
    if (i >= 0) total += (i === 0 || /[^a-z0-9]/.test(hay[i - 1]!) ? 100 : 60) - Math.min(i, 40) / 4 + (hay.startsWith(w, i) && t.length === w.length ? 50 : 0)
    else if (w.length >= 2 && ini.includes(w)) total += 30
    else return null
  }
  return total
}

export interface PaletteContext {
  repeaterName: string
  /** The workbench's views that have a tab. */
  views: { id: string; label: string }[]
  /** The aiming view exists in this build. */
  hasAim: boolean
  neighbours: { key: string; name: string }[]
  repeaters: { key: string; name: string }[]
  currentKey: string
  /** A trace to a neighbour can be built (the repeater's hash is known). */
  canTrace: boolean
  /** A request to this repeater is already on its way; one at a time. */
  inFlight: boolean
  go: {
    view: (id: string) => void
    select: (key: string) => void
    openRepeater: (key: string) => void
    /** Send a request: 'status', 'neighbours', 'clock sync', or 'trace' with the neighbour's key. */
    request: (what: 'status' | 'neighbours' | 'clock sync' | 'trace', arg?: string) => void
    copyKey: () => void
    markEvent: () => void
    linkTest: () => void
  }
}

/** Every command the palette can offer for this repeater, in display order. */
export function buildCommands(c: PaletteContext): Command[] {
  const busy = c.inFlight ? 'A request to this repeater is already on its way' : null
  const out: Command[] = [
    { id: 'status', unavailable: busy, group: 'This repeater', title: 'Request status', keywords: 'battery noise uptime counters', perm: 'network:diagnose', transmits: true, run: () => c.go.request('status') },
    { id: 'neighbours', unavailable: busy, group: 'This repeater', title: 'Fetch neighbours', keywords: 'neighbor table', perm: 'network:diagnose', transmits: true, run: () => c.go.request('neighbours') },
    { id: 'link-test', group: 'This repeater', title: 'Run a link test', keywords: 'wizard diagnostics traces', perm: 'network:diagnose', run: () => c.go.linkTest() },
    { id: 'clock', unavailable: busy, group: 'This repeater', title: 'Clock sync', keywords: 'time skew set clock', perm: 'repeater:admin', transmits: true, run: () => c.go.request('clock sync') },
    { id: 'mark', group: 'This repeater', title: 'Mark event', keywords: 'marker note antenna moved', perm: 'network:diagnose', run: () => c.go.markEvent() },
    { id: 'copy', group: 'This repeater', title: 'Copy public key', keywords: 'clipboard', run: () => c.go.copyKey() },
  ]
  if (c.hasAim) out.push({ id: 'aim', group: 'This repeater', title: 'Start aiming', keywords: 'antenna aim meter', perm: 'network:diagnose', run: () => c.go.view('aim') })
  for (const v of c.views) out.push({ id: `view-${v.id}`, group: 'Views', title: `Open ${v.label}`, keywords: 'view tab page', run: () => c.go.view(v.id) })
  for (const n of c.neighbours) {
    out.push({ id: `go-${n.key}`, group: 'Neighbours', title: `Go to ${n.name}`, keywords: 'row neighbour select jump', run: () => c.go.select(n.key) })
    out.push({
      id: `trace-${n.key}`,
      group: 'Neighbours',
      title: `Trace to ${n.name}`,
      keywords: 'neighbour',
      perm: 'network:diagnose',
      transmits: true,
      unavailable: busy ?? (c.canTrace ? null : 'The repeater’s hash is not known, so a trace path cannot be built'),
      run: () => c.go.request('trace', n.key),
    })
  }
  for (const r of c.repeaters) if (r.key !== c.currentKey) out.push({ id: `repeater-${r.key}`, group: 'Other repeaters', title: `Switch to ${r.name}`, keywords: 'open repeater node', run: () => c.go.openRepeater(r.key) })
  return out
}

/**
 * The commands that match a query, each gated. With no query: in group order.
 * With one: best match first, and an enabled command before a disabled one of
 * the same score. Disabled commands stay listed so the reason can be read.
 */
export function filterCommands(cmds: Command[], query: string, g: Gating): Entry[] {
  const scored: { e: Entry; s: number; i: number }[] = []
  cmds.forEach((cmd, i) => {
    const s = matchScore(cmd.title, cmd.keywords ?? '', query)
    if (s !== null) scored.push({ e: gate(cmd, g), s, i })
  })
  const empty = query.trim() === ''
  scored.sort((a, b) => {
    if (empty) return GROUP_ORDER.indexOf(a.e.cmd.group) - GROUP_ORDER.indexOf(b.e.cmd.group) || a.i - b.i
    return b.s - a.s || Number(b.e.enabled) - Number(a.e.enabled) || GROUP_ORDER.indexOf(a.e.cmd.group) - GROUP_ORDER.indexOf(b.e.cmd.group) || a.i - b.i
  })
  return scored.map((x) => x.e)
}
