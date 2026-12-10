// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { Permission } from '../api/types'

export const PERMISSION_LABELS: Record<Permission, string> = {
  read: 'Read mesh state, messages and packets',
  'messages:send': 'Send direct and channel messages',
  'network:diagnose': 'Transmit for troubleshooting (traces, path discovery, status requests, adverts)',
  'repeater:admin': 'Log in to repeaters/rooms and run remote CLI commands',
  'radio:config': "Change the companion radio's configuration, contacts and channels; reboot",
  'radio:secrets': 'Export/import the private key and reveal channel secrets',
  admin: 'Manage users, tokens, integrations and read the audit log',
}

export function missingPermissionText(perm: Permission): string {
  return `Requires the "${perm}" permission`
}
