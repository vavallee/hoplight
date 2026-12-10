// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

export interface HexDumpRow {
  offset: string // e.g. "0010"
  bytes: string[] // two-char lowercase hex per byte
  hex: string // bytes joined with spaces, padded to the row width
  ascii: string // printable ASCII, '.' otherwise
}

/** Normalise user-pasted hex: strip whitespace, 0x prefixes and separators. */
export function cleanHex(input: string): string {
  return input
    .replace(/0x/gi, '')
    .replace(/[\s:,-]/g, '')
    .toLowerCase()
}

export function isValidHex(input: string): boolean {
  const h = cleanHex(input)
  return h.length > 0 && h.length % 2 === 0 && /^[0-9a-f]+$/.test(h)
}

export function hexToBytes(hex: string): number[] {
  const h = cleanHex(hex)
  const out: number[] = []
  for (let i = 0; i + 1 < h.length; i += 2) {
    const b = parseInt(h.slice(i, i + 2), 16)
    if (Number.isNaN(b)) break
    out.push(b)
  }
  return out
}

/** Classic hex dump: offset, `width` bytes per row, printable ASCII gutter. */
export function hexDump(hex: string, width = 16): HexDumpRow[] {
  const bytes = hexToBytes(hex)
  const rows: HexDumpRow[] = []
  for (let off = 0; off < bytes.length; off += width) {
    const chunk = bytes.slice(off, off + width)
    const hb = chunk.map((b) => b.toString(16).padStart(2, '0'))
    const pad = width - chunk.length
    rows.push({
      offset: off.toString(16).padStart(4, '0'),
      bytes: hb,
      hex: hb.join(' ') + (pad > 0 ? '   '.repeat(pad) : ''),
      ascii: chunk.map((b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : '.')).join(''),
    })
  }
  return rows
}
