// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { ContactFilter, MessageKind, PacketFilter } from './types'

/** Central react-query key factory. Prefix arrays let the WS layer update or
 * invalidate families of queries at once. */
export const qk = {
  me: ['auth', 'me'] as const,
  authConfig: ['auth', 'config'] as const,
  info: ['info'] as const,

  radio: ['radio'] as const,
  radioAdvanced: ['radio', 'advanced'] as const,
  radioTx: ['radio', 'tx'] as const,
  samplesAll: ['radio', 'samples'] as const,
  samples: (since: string) => ['radio', 'samples', since] as const,
  selfTelemetry: ['radio', 'self-telemetry'] as const,
  stats: ['stats', 'overview'] as const,

  contactsAll: ['contacts', 'list'] as const,
  contacts: (f: ContactFilter = {}) => ['contacts', 'list', f] as const,
  contact: (key: string) => ['contacts', 'one', key] as const,
  contactAdverts: (key: string) => ['contacts', 'adverts', key] as const,
  contactHistory: (key: string, kind: 'status' | 'lpp') => ['contacts', 'history', key, kind] as const,
  storedNeighbours: (key: string) => ['contacts', 'neighbours', key] as const,
  contactReachability: (key: string) => ['contacts', 'reachability', key] as const,
  contactLinks: (key: string, since: string) => ['contacts', 'links', key, since] as const,
  contactRouteHistory: (key: string, range: string) => ['contacts', 'route-history', key, range] as const,
  contactRouteSegments: (key: string, range: string) => ['contacts', 'route-segments', key, range] as const,
  contactReachedThrough: (key: string, range: string) => ['contacts', 'reached-through', key, range] as const,
  contactMarkers: (key: string) => ['contacts', 'markers', key] as const,
  contactExport: (key: string) => ['contacts', 'export', key] as const,

  channels: ['channels'] as const,
  conversations: ['conversations'] as const,
  messagesAll: ['messages'] as const,
  messages: (kind: MessageKind, conversation: string) => ['messages', kind, conversation] as const,

  packetsAll: ['packets', 'list'] as const,
  packets: (f: PacketFilter) => ['packets', 'list', f] as const,
  packet: (id: number) => ['packets', 'one', id] as const,
  liveFeed: ['packets', 'live'] as const,

  traces: ['diag', 'traces'] as const,
  diagRuns: ['diag', 'runs'] as const,
  diagRunsFor: (key: string) => ['diag', 'runs', 'repeater', key] as const,
  diagRun: (id: number) => ['diag', 'run', id] as const,
  diagPolicy: ['diag', 'policy'] as const,

  topologyAll: ['network', 'topology'] as const,
  topology: (since: string) => ['network', 'topology', since] as const,
  networkAdverts: (since: string) => ['network', 'adverts', since] as const,
  networkNeighbours: ['network', 'neighbours'] as const,
  repeaterActivity: (since: string) => ['network', 'repeaters', since] as const,
  nodeClocks: (since: string) => ['network', 'clocks', since] as const,
  echoes: (since: string) => ['network', 'echoes', since] as const,
  echoCopies: (hash: string) => ['packets', 'copies', hash] as const,
  coverage: (since: string) => ['network', 'coverage', since] as const,
  links: (since: string) => ['network', 'links', since] as const,
  collisions: (since: string) => ['network', 'collisions', since] as const,

  users: ['admin', 'users'] as const,
  audit: (action: string) => ['admin', 'audit', action] as const,
  tokens: (all: boolean) => ['tokens', all] as const,
  integrations: ['integrations'] as const,
  integrationEvents: ['integrations', 'events'] as const,

  // Client-side caches fed only by WebSocket events.
  liveAdverts: ['live', 'adverts'] as const,
  liveLog: ['live', 'log'] as const,
  liveDiscover: ['live', 'discover'] as const,
  repeaterStatus: (key: string) => ['repeater', 'status', key] as const,
  repeaterTelemetry: (key: string) => ['repeater', 'telemetry', key] as const,
  pathResult: (key: string) => ['repeater', 'path', key] as const,
  cliLog: (key: string) => ['repeater', 'cli', key] as const,
}
