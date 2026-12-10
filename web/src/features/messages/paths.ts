// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { Message, PathHop } from '../../api/types'
import { hopCountLabel, hopLabel } from '../../lib/paths'

/** One line describing how a message travelled, or "" when nothing is known. */
export function pathSummary(m: Message): string {
  const paths = m.paths ?? []
  const out = m.direction === 'out'
  if (paths.length === 0) {
    if (m.path_len === null || m.path_len < 0 || m.path_len === 255) return ''
    return m.path_len === 0 ? 'direct' : `${hopCountLabel(m.path_len)} · relays not captured`
  }
  if (out) {
    const names = unique(paths.flatMap((p) => p.hops ?? []))
    return names.length ? `repeated by ${names.join(', ')}` : ''
  }
  // The shortest path says most about how far away the sender is.
  const best = paths.reduce((a, b) => ((b.hops?.length ?? 0) < (a.hops?.length ?? 0) ? b : a))
  const hops = best.hops ?? []
  const via = hops.length ? ` · via ${hops.map(hopLabel).join(' › ')}` : ''
  const more = paths.length > 1 ? ` · ${paths.length} paths` : ''
  return `${hopCountLabel(hops.length)}${via}${more}`
}

function unique(hops: PathHop[]): string[] {
  return [...new Set(hops.map(hopLabel))]
}

export type TextPart = { text: string } | { mention: string }

/** Split MeshCore "@[Name]" mentions out of a message. */
export function splitMentions(text: string): TextPart[] {
  const out: TextPart[] = []
  let last = 0
  for (const m of text.matchAll(/@\[([^\]\n]{1,64})\]/g)) {
    if (m.index > last) out.push({ text: text.slice(last, m.index) })
    out.push({ mention: m[1] })
    last = m.index + m[0].length
  }
  if (last < text.length) out.push({ text: text.slice(last) })
  return out
}
