import type { MessageKind } from '../../api/types'

export interface ConvRef {
  kind: MessageKind
  /** dm: contact public key; channel: channel id as string */
  id: string
}

/** Route/read-state key: "dm:<key>" or "ch:<id>". */
export function convKey(c: ConvRef): string {
  return `${c.kind === 'dm' ? 'dm' : 'ch'}:${c.id}`
}

export function parseConvKey(s: string | undefined): ConvRef | null {
  if (!s) return null
  const m = /^(dm|ch):(.+)$/.exec(s)
  if (!m) return null
  if (m[1] === 'dm') {
    const key = m[2].toLowerCase()
    return /^[0-9a-f]{64}$/.test(key) ? { kind: 'dm', id: key } : null
  }
  return /^\d+$/.test(m[2]) ? { kind: 'channel', id: m[2] } : null
}

/** Message path field: comma-separated hop hex, or concatenated hex. */
export function messageHops(path: string, pathLen: number | null): string[] {
  if (!path) return []
  if (path.includes(',')) return path.split(',').map((s) => s.trim()).filter(Boolean)
  const n = pathLen && pathLen > 0 ? pathLen : 0
  const w = n > 0 && path.length % n === 0 ? path.length / n : 2
  const out: string[] = []
  for (let i = 0; i + w <= path.length; i += w) out.push(path.slice(i, i + w))
  return out
}
