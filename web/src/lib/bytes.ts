// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

const encoder = new TextEncoder()

/** UTF-8 byte length, which is what the radio limits (not JS string length). */
export function utf8ByteLength(s: string): number {
  return encoder.encode(s).length
}

/** MeshCore MAX_TEXT_LEN for a single text payload. */
export const MAX_TEXT_LEN = 160

/**
 * Composer byte limit. DMs carry the text alone; channel messages are sent as
 * "<node name>: <text>", so the name and ": " come out of the same budget.
 */
export function composerLimit(kind: 'dm' | 'channel', nodeName = ''): number {
  if (kind === 'dm') return MAX_TEXT_LEN
  return Math.max(0, MAX_TEXT_LEN - utf8ByteLength(nodeName) - 2)
}

/** Truncate a string to at most maxBytes of UTF-8 without splitting a code point. */
export function truncateUtf8(s: string, maxBytes: number): string {
  if (utf8ByteLength(s) <= maxBytes) return s
  let out = ''
  let used = 0
  for (const ch of s) {
    const n = utf8ByteLength(ch)
    if (used + n > maxBytes) break
    out += ch
    used += n
  }
  return out
}
