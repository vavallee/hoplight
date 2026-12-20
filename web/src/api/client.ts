// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { ReachedThrough, RouteHistory, RouteRange, RouteSegments } from './remoteTypes'
import type {
  AddContactRequest,
  ApiErrorBody,
  ApiInfo,
  ApiToken,
  AuditEntry,
  AuthConfig,
  Channel,
  Collisions,
  Coverage,
  Echo,
  Links,
  CliReply,
  Contact,
  ContactExport,
  ContactFilter,
  ContactPatch,
  Conversation,
  CreatedToken,
  DiagPolicy,
  DiagRun,
  DiscoverEntry,
  DiscoverRequest,
  Dissection,
  Integration,
  IntegrationEvents,
  IntegrationRequest,
  LinkTestParams,
  LoginRequest,
  LoginResult,
  LPPValue,
  Me,
  Message,
  MessageFilter,
  LinkSample,
  Marker,
  MarkerCreate,
  MarkerPatch,
  Neighbor,
  NodeActivity,
  NodeClock,
  Reachability,
  TxState,
  OwnerInfo,
  Packet,
  PacketDetail,
  PacketFilter,
  PathResult,
  RadioAdvanced,
  RadioConfigPatch,
  RadioResponse,
  RadioSample,
  RadioState,
  RepeaterStatus,
  RepeatTraceParams,
  Role,
  StatsOverview,
  TelemetryPoint,
  Topology,
  TraceRecord,
  TraceRequest,
  TraceResult,
  User,
  AdvertObservation,
  ACLEntry,
  Permission,
} from './types'

/** Error thrown for every non-2xx response. */
export class ApiError extends Error {
  readonly status: number
  readonly code?: string
  constructor(status: number, message: string, code?: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

let csrfToken: string | undefined

/** Set from /auth/me; sent as X-CSRF-Token on every unsafe request. */
export function setCsrfToken(token: string | undefined) {
  csrfToken = token || undefined
}

export function getCsrfToken() {
  return csrfToken
}

/** Builds the login URL that brings the user back to `returnTo`. */
export function loginUrl(returnTo: string): string {
  const safe = returnTo.startsWith('/') && !returnTo.startsWith('//') && !returnTo.startsWith('/login') ? returnTo : '/'
  return safe === '/' ? '/login' : `/login?return=${encodeURIComponent(safe)}`
}

function defaultUnauthorized() {
  const here = window.location.pathname + window.location.search
  if (window.location.pathname === '/login') return
  window.location.assign(loginUrl(here))
}

let onUnauthorized: () => void = defaultUnauthorized

/** Overrides the 401 handler (tests, or an in-app redirect). */
export function setUnauthorizedHandler(fn: (() => void) | null) {
  onUnauthorized = fn ?? defaultUnauthorized
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  body?: unknown
  query?: Record<string, string | number | boolean | undefined | null | (string | number)[]>
  /** Do not redirect to /login on 401 (login form, public endpoints). */
  noAuthRedirect?: boolean
  signal?: AbortSignal
}

export function buildQuery(query: RequestOptions['query']): string {
  if (!query) return ''
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === null || v === '') continue
    if (Array.isArray(v)) {
      if (v.length) p.set(k, v.join(','))
    } else if (typeof v === 'boolean') {
      p.set(k, v ? '1' : '0')
    } else {
      p.set(k, String(v))
    }
  }
  const s = p.toString()
  return s ? `?${s}` : ''
}

export async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const method = opts.method ?? 'GET'
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json'
  if (UNSAFE.has(method) && csrfToken) headers['X-CSRF-Token'] = csrfToken
  const res = await fetch(path + buildQuery(opts.query), {
    method,
    headers,
    credentials: 'same-origin',
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    signal: opts.signal,
  })
  if (res.status === 401 && !opts.noAuthRedirect) {
    onUnauthorized()
  }
  if (!res.ok) {
    let msg = res.statusText || `HTTP ${res.status}`
    let code: string | undefined
    try {
      const body = (await res.json()) as Partial<ApiErrorBody>
      if (body && typeof body.error === 'string') msg = body.error
      if (body && typeof body.code === 'string') code = body.code
    } catch {
      // non-JSON error body
    }
    throw new ApiError(res.status, msg, code)
  }
  if (res.status === 204 || res.status === 202) {
    // 202 responses may carry a body (diag start); try to read it.
    const text = await res.text().catch(() => '')
    return (text ? JSON.parse(text) : undefined) as T
  }
  const text = await res.text()
  return (text ? JSON.parse(text) : undefined) as T
}

const V1 = '/api/v1'
const enc = encodeURIComponent

export const api = {
  // auth
  info: () => request<ApiInfo>(`${V1}/`),
  authConfig: () => request<AuthConfig>(`${V1}/auth/config`, { noAuthRedirect: true }),
  login: (username: string, password: string) =>
    request<{ ok: boolean }>(`${V1}/auth/login`, { method: 'POST', body: { username, password }, noAuthRedirect: true }),
  logout: () => request<{ ok: boolean; idp_logout_url?: string }>(`${V1}/auth/logout`, { method: 'POST', noAuthRedirect: true }),
  me: () => request<Me>(`${V1}/auth/me`),
  changePassword: (current: string, next: string) =>
    request<{ ok: boolean }>(`${V1}/auth/password`, { method: 'POST', body: { current, new: next } }),

  // tokens
  tokens: (all = false) => request<ApiToken[]>(`${V1}/tokens`, { query: { all: all ? 1 : undefined } }),
  createToken: (name: string, scopes: Permission[], expiresInDays: number) =>
    request<CreatedToken>(`${V1}/tokens`, { method: 'POST', body: { name, scopes, expires_in_days: expiresInDays } }),
  revokeToken: (id: number) => request<void>(`${V1}/tokens/${id}`, { method: 'DELETE' }),

  // admin
  users: () => request<User[]>(`${V1}/admin/users`),
  createUser: (username: string, password: string, role: Role) =>
    request<User>(`${V1}/admin/users`, { method: 'POST', body: { username, password, role } }),
  updateUser: (id: number, patch: { role?: Role; disabled?: boolean; password?: string }) =>
    request<User>(`${V1}/admin/users/${id}`, { method: 'PATCH', body: patch }),
  deleteUser: (id: number) => request<void>(`${V1}/admin/users/${id}`, { method: 'DELETE' }),
  audit: (q: { before?: number; limit?: number; action?: string }) => request<AuditEntry[]>(`${V1}/admin/audit`, { query: q }),

  // integrations
  integrations: () => request<Integration[]>(`${V1}/integrations`),
  integrationEvents: () => request<IntegrationEvents>(`${V1}/integrations/events`),
  createIntegration: (body: IntegrationRequest) => request<Integration>(`${V1}/integrations`, { method: 'POST', body }),
  updateIntegration: (id: number, body: IntegrationRequest) =>
    request<Integration>(`${V1}/integrations/${id}`, { method: 'PUT', body }),
  deleteIntegration: (id: number) => request<void>(`${V1}/integrations/${id}`, { method: 'DELETE' }),
  testIntegration: (id: number) => request<{ status: string }>(`${V1}/integrations/${id}/test`, { method: 'POST' }),

  // radio
  radio: () => request<RadioResponse>(`${V1}/radio`),
  radioTx: () => request<TxState>(`${V1}/radio/tx`),
  patchRadioConfig: (patch: RadioConfigPatch) => request<RadioState>(`${V1}/radio/config`, { method: 'PATCH', body: patch }),
  radioAdvanced: () => request<RadioAdvanced>(`${V1}/radio/advanced`),
  radioSamples: (since = '24h') => request<RadioSample[]>(`${V1}/radio/samples`, { query: { since } }),
  selfTelemetry: () => request<LPPValue[]>(`${V1}/radio/self-telemetry`),
  sendAdvert: (flood: boolean) => request<void>(`${V1}/radio/advert`, { method: 'POST', body: { flood } }),
  clockSync: () => request<void>(`${V1}/radio/clock-sync`, { method: 'POST' }),
  reboot: () => request<void>(`${V1}/radio/reboot`, { method: 'POST' }),
  reconnect: () => request<void>(`${V1}/radio/reconnect`, { method: 'POST' }),
  disconnect: () => request<void>(`${V1}/radio/disconnect`, { method: 'POST' }),
  companionCli: (command: string) => request<CliReply>(`${V1}/radio/cli`, { method: 'POST', body: { command } }),
  exportPrivateKey: () => request<{ private_key: string }>(`${V1}/radio/private-key/export`, { method: 'POST' }),
  importPrivateKey: (privateKey: string) =>
    request<RadioState>(`${V1}/radio/private-key/import`, { method: 'POST', body: { private_key: privateKey } }),
  selfExport: () => request<ContactExport>(`${V1}/radio/export`),

  // contacts
  contacts: (f: ContactFilter = {}) => request<Contact[]>(`${V1}/contacts`, { query: { ...f } }),
  addContact: (body: AddContactRequest) => request<Contact>(`${V1}/contacts`, { method: 'POST', body }),
  contact: (key: string) => request<Contact>(`${V1}/contacts/${enc(key)}`),
  patchContact: (key: string, patch: ContactPatch) => request<Contact>(`${V1}/contacts/${enc(key)}`, { method: 'PATCH', body: patch }),
  deleteContact: (key: string) => request<void>(`${V1}/contacts/${enc(key)}`, { method: 'DELETE' }),
  exportContact: (key: string) => request<ContactExport>(`${V1}/contacts/${enc(key)}/export`),
  contactAdverts: (key: string, since = '168h', limit = 500) =>
    request<AdvertObservation[]>(`${V1}/contacts/${enc(key)}/adverts`, { query: { since, limit } }),
  contactHistory: <T = unknown>(key: string, kind: 'status' | 'lpp', since = '168h', limit = 1000) =>
    request<TelemetryPoint<T>[]>(`${V1}/contacts/${enc(key)}/history`, { query: { kind, since, limit } }),
  storedNeighbours: (key: string) => request<Neighbor[]>(`${V1}/contacts/${enc(key)}/neighbours`),
  contactReachability: (key: string) => request<Reachability>(`${V1}/contacts/${enc(key)}/reachability`),
  contactLinks: (key: string, since = '168h') => request<LinkSample[]>(`${V1}/contacts/${enc(key)}/links`, { query: { since } }),
  contactRouteHistory: (key: string, range: RouteRange = {}) => request<RouteHistory>(`${V1}/contacts/${enc(key)}/route-history`, { query: { ...range } }),
  contactRouteSegments: (key: string, range: RouteRange = {}) => request<RouteSegments>(`${V1}/contacts/${enc(key)}/route-segments`, { query: { ...range } }),
  contactReachedThrough: (key: string, range: RouteRange = {}) => request<ReachedThrough>(`${V1}/contacts/${enc(key)}/reached-through`, { query: { ...range } }),
  contactMarkers: (key: string, range: { from?: string; to?: string } = {}) =>
    request<Marker[]>(`${V1}/contacts/${enc(key)}/markers`, { query: range }),
  createMarker: (key: string, m: MarkerCreate) => request<Marker>(`${V1}/contacts/${enc(key)}/markers`, { method: 'POST', body: m }),
  patchMarker: (key: string, id: number, patch: MarkerPatch) =>
    request<Marker>(`${V1}/contacts/${enc(key)}/markers/${id}`, { method: 'PATCH', body: patch }),
  deleteMarker: (key: string, id: number) => request<void>(`${V1}/contacts/${enc(key)}/markers/${id}`, { method: 'DELETE' }),
  resetPath: (key: string) => request<void>(`${V1}/contacts/${enc(key)}/reset-path`, { method: 'POST' }),
  setPath: (key: string, hops: string[]) => request<void>(`${V1}/contacts/${enc(key)}/path`, { method: 'PUT', body: { hops } }),
  discoverPath: (key: string) => request<PathResult>(`${V1}/contacts/${enc(key)}/discover-path`, { method: 'POST' }),
  repeaterStatus: (key: string) => request<RepeaterStatus>(`${V1}/contacts/${enc(key)}/status`, { method: 'POST' }),
  repeaterTelemetry: (key: string) => request<LPPValue[]>(`${V1}/contacts/${enc(key)}/telemetry`, { method: 'POST' }),
  fetchNeighbours: (key: string) => request<Neighbor[]>(`${V1}/contacts/${enc(key)}/neighbours`, { method: 'POST' }),
  ownerInfo: (key: string) => request<OwnerInfo>(`${V1}/contacts/${enc(key)}/owner-info`, { method: 'POST' }),
  repeaterLogin: (key: string, body: LoginRequest) =>
    request<LoginResult>(`${V1}/contacts/${enc(key)}/login`, { method: 'POST', body }),
  forgetPassword: (key: string) => request<void>(`${V1}/contacts/${enc(key)}/saved-password`, { method: 'DELETE' }),
  repeaterAcl: (key: string) => request<ACLEntry[]>(`${V1}/contacts/${enc(key)}/acl`, { method: 'POST' }),
  repeaterCli: (key: string, command: string) =>
    request<CliReply>(`${V1}/contacts/${enc(key)}/cli`, { method: 'POST', body: { command } }),

  // channels
  channels: (reveal = false) => request<Channel[]>(`${V1}/channels`, { query: { reveal: reveal ? 1 : undefined } }),
  addChannel: (name: string, secret: string) => request<Channel>(`${V1}/channels`, { method: 'POST', body: { name, secret } }),
  patchChannel: (id: number, patch: { muted?: boolean; flood_scope?: string }) =>
    request<Channel>(`${V1}/channels/${id}`, { method: 'PATCH', body: patch }),
  deleteChannel: (id: number) => request<void>(`${V1}/channels/${id}`, { method: 'DELETE' }),

  // messages
  conversations: () => request<Conversation[]>(`${V1}/conversations`),
  markRead: (conversation: string, lastId: number) =>
    request<void>(`${V1}/conversations/read`, { method: 'POST', body: { conversation, last_id: lastId } }),
  markAllRead: () => request<void>(`${V1}/conversations/read`, { method: 'POST', body: { all: true } }),
  messages: (f: MessageFilter) => request<Message[]>(`${V1}/messages`, { query: { ...f } }),
  sendDM: (publicKey: string, text: string) =>
    request<Message>(`${V1}/messages/dm`, { method: 'POST', body: { public_key: publicKey, text } }),
  sendChannel: (channelId: number, text: string) =>
    request<Message>(`${V1}/messages/channel`, { method: 'POST', body: { channel_id: channelId, text } }),

  // packets
  packets: (f: PacketFilter = {}) => request<Packet[]>(`${V1}/packets`, { query: { ...f } }),
  packet: (id: number) => request<PacketDetail>(`${V1}/packets/${id}`),
  decodePacket: (hex: string) => request<Dissection>(`${V1}/packets/decode`, { method: 'POST', body: { hex } }),

  // diagnostics
  trace: (body: TraceRequest) => request<TraceResult>(`${V1}/diag/trace`, { method: 'POST', body }),
  traces: (limit = 100, runId?: number) => request<TraceRecord[]>(`${V1}/diag/traces`, { query: { limit, run_id: runId } }),
  discover: (body: DiscoverRequest) => request<DiscoverEntry[]>(`${V1}/diag/discover`, { method: 'POST', body }),
  startLinkTest: (p: Partial<LinkTestParams> & { repeater: string }) =>
    request<{ id: number }>(`${V1}/diag/link-test`, { method: 'POST', body: p }),
  startRepeatTrace: (p: Partial<RepeatTraceParams> & { hops: string[] }) =>
    request<{ id: number }>(`${V1}/diag/repeat-trace`, { method: 'POST', body: p }),
  diagRuns: (limit = 50) => request<DiagRun[]>(`${V1}/diag/runs`, { query: { limit } }),
  /** Link tests of this repeater and repeat traces that target it, newest first. */
  diagRunsFor: (repeater: string, limit = 50) => request<DiagRun[]>(`${V1}/diag/runs`, { query: { repeater, limit } }),
  diagRun: (id: number) => request<DiagRun>(`${V1}/diag/runs/${id}`),
  cancelDiagRun: (id: number) => request<void>(`${V1}/diag/runs/${id}/cancel`, { method: 'POST' }),
  diagPolicy: () => request<DiagPolicy>(`${V1}/diag/policy`),

  // network
  topology: (since = '24h') => request<Topology>(`${V1}/network/topology`, { query: { since } }),
  networkAdverts: (since = '24h', key?: string, limit?: number) =>
    request<AdvertObservation[]>(`${V1}/network/adverts`, { query: { since, key, limit } }),
  networkNeighbours: () => request<Neighbor[]>(`${V1}/network/neighbours`),
  repeaterActivity: (since = '24h') => request<NodeActivity[]>(`${V1}/network/repeaters`, { query: { since } }),
  echoes: (since = '24h') => request<Echo[]>(`${V1}/network/echoes`, { query: { since } }),
  coverage: (since = '168h') => request<Coverage>(`${V1}/network/coverage`, { query: { since } }),
  links: (since = '168h') => request<Links>(`${V1}/network/links`, { query: { since } }),
  collisions: (since = '168h') => request<Collisions>(`${V1}/network/collisions`, { query: { since } }),
  nodeClocks: (since = '168h') => request<NodeClock[]>(`${V1}/network/clocks`, { query: { since } }),
  statsOverview: () => request<StatsOverview>(`${V1}/stats/overview`),
}

export type Api = typeof api
