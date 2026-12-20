// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { Reachability, ReachabilityBrief } from '../../../api/types'
import { duration, relativeTime } from '../../../lib/format'

/** The headline of a reachability state: always words, the colour and icon are extra. */
export function reachHeadline(r: Pick<ReachabilityBrief, 'state' | 'since'>, now = Date.now()): string {
  switch (r.state) {
    case 'answering':
      return 'Answering'
    case 'heard_not_answering':
      return 'Heard but not answering'
    case 'never_replied':
      return 'Never replied'
    case 'silent':
      return r.since ? `Silent since ${duration((now - r.since) / 1000)}` : 'Silent'
  }
}

function every(secs: number): string {
  if (secs >= 3600 && secs % 3600 === 0) return `${secs / 3600}h`
  if (secs >= 60) return `${Math.round(secs / 60)}m`
  return `${secs}s`
}

/** One plain sentence or two about what the state is based on. */
export function reachExplanation(r: Reachability, now = Date.now()): string {
  const parts: string[] = []
  const heard = r.last_heard_at ? `last heard ${relativeTime(r.last_heard_at, now)}` : 'never heard on the mesh'
  if (r.last_reply_at) {
    const kind = r.last_reply_kind ? ` (${r.last_reply_kind})` : ''
    parts.push(`Last reply ${relativeTime(r.last_reply_at, now)}${kind}`)
    parts.push(heard)
  } else {
    parts.push('No reply to a request has been recorded')
    parts.push(heard)
  }
  let text = parts.join('; ') + '.'
  if (r.state === 'answering' && r.expected_interval_secs) text += ` Expected every ${every(r.expected_interval_secs)}.`
  if (r.attempts_since_reply && r.attempts_since_reply > 0) text += ` ${r.attempts_since_reply} request${r.attempts_since_reply === 1 ? '' : 's'} since, no reply.`
  return text
}

/** True when a reading is older than `windowSecs`, or has no time at all. */
export function isStale(ms: number | null | undefined, windowSecs: number, now = Date.now()): boolean {
  if (!ms) return true
  return now - ms > windowSecs * 1000
}
