// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

/** MeshCore ClientACL.h: the low two bits of an entry's permissions are the role (PERM_ACL_ROLE_MASK). */
export type AclRole = 'guest' | 'read-only' | 'read-write' | 'admin'

export interface DecodedPermissions {
  role: AclRole
  canRead: boolean
  canConfigure: boolean
  /** Bits above the role mask; the repeater firmware does not name them. */
  extraFlags: number
  text: string
}

const ROLES: { role: AclRole; label: string; what: string; read: boolean; configure: boolean }[] = [
  { role: 'guest', label: 'Guest', what: 'can log in, nothing else', read: false, configure: false },
  { role: 'read-only', label: 'Read-only', what: 'can read status and telemetry', read: true, configure: false },
  { role: 'read-write', label: 'Read-write', what: 'can read and post', read: true, configure: false },
  { role: 'admin', label: 'Admin', what: 'can read status, change settings and run commands', read: true, configure: true },
]

export function decodePermissions(permissions: number): DecodedPermissions {
  const byte = permissions & 0xff
  const r = ROLES[byte & 3]
  const extraFlags = byte & ~3
  const flags = extraFlags ? `, flags 0x${extraFlags.toString(16)} (not named by the firmware)` : ''
  return { role: r.role, canRead: r.read, canConfigure: r.configure, extraFlags, text: `${r.label}: ${r.what}${flags} (0x${byte.toString(16)})` }
}
