// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later


/** The repeater's `clock` reply: "%02d:%02d - %d/%d/%d UTC" (hour, minute, day, month, year). Minute resolution. */
export function parseCliClock(reply: string): number | null {
  const m = /(\d{1,2}):(\d{2}) - (\d{1,2})\/(\d{1,2})\/(\d{4}) UTC/.exec(reply)
  if (!m) return null
  const [h, mi, d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])]
  if (h > 23 || mi > 59 || d < 1 || d > 31 || mo < 1 || mo > 12) return null
  return Date.UTC(y, mo - 1, d, h, mi)
}

/** `clock sync` answers "OK - clock set: ..." or refuses with "ERR: clock cannot go backwards" when the node is ahead. */
export function syncOutcome(reply: string): 'set' | 'ahead' | 'unknown' {
  if (/^OK - clock set/.test(reply)) return 'set'
  if (/clock cannot go backwards/.test(reply)) return 'ahead'
  return 'unknown'
}

/** Seconds the node's clock was ahead of HopLight's when it logged in (login result time is in seconds); null when the login carried no time. */
export function skewFromLogin(login: { server_time: number }, loggedAtMs: number): number | null {
  if (!login.server_time) return null
  return Math.round(login.server_time - loggedAtMs / 1000)
}

export function skewText(secs: number | null): string {
  if (secs === null) return 'unknown'
  if (secs === 0) return 'in step'
  const a = Math.abs(secs)
  const m = Math.floor((a % 3600) / 60)
  const d = a >= 3600 ? `${Math.floor(a / 3600)} h${m ? ` ${m} min` : ''}` : a >= 120 ? `${Math.round(a / 60)} min` : `${a} s`
  return `${d} ${secs > 0 ? 'ahead' : 'behind'}`
}

/** Same thresholds as the server's NodeClock status (internal/diag/health.go clockStatus), without the "unset" case. */
export function clockStatus(secs: number): 'ok' | 'drift' | 'wrong' {
  const a = Math.abs(secs)
  return a < 120 ? 'ok' : a < 3600 ? 'drift' : 'wrong'
}

