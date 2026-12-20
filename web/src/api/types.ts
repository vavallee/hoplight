// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

// Handwritten types for the HopLight REST/WebSocket API. Source of truth is
// the Go code under internal/ (json tags). Time units vary by field and are
// noted on each: "s" = Unix seconds, "ms" = Unix milliseconds, ISO = RFC 3339.

export type Permission =
  | 'read'
  | 'messages:send'
  | 'network:diagnose'
  | 'repeater:admin'
  | 'radio:config'
  | 'radio:secrets'
  | 'admin'

export const ALL_PERMISSIONS: Permission[] = [
  'read',
  'messages:send',
  'network:diagnose',
  'repeater:admin',
  'radio:config',
  'radio:secrets',
  'admin',
]

export type Role = 'viewer' | 'operator' | 'admin'

export interface ApiErrorBody {
  error: string
  code?: string
}

// --- auth / identity ---------------------------------------------------------

export interface AuthConfig {
  mode: string
  oidc: boolean
  local: boolean
}

export interface User {
  id: number
  username: string
  email: string
  display_name: string
  source: string // local | oidc | proxy
  role: Role
  disabled: boolean
  created_at: number // s
  last_login_at: number // s
}

/** Raster basemap: a tile URL template and its (HTML) attribution. */
export interface MapSettings {
  tile_url: string
  attribution: string
}

/** GET /api/v1/: what the running server was built from. */
export interface ApiInfo {
  name: string
  version: string
  commit: string
  openapi: string
}

export interface Me {
  user: User
  via: 'session' | 'token' | 'proxy'
  permissions: Permission[]
  csrf_token?: string
  map: MapSettings
}

export interface ApiToken {
  id: number
  user_id: number
  username?: string
  name: string
  prefix: string
  scopes: Permission[]
  created_at: number // s
  expires_at: number // s, 0 = never
  last_used_at: number // s
  revoked_at: number // s, 0 = active
}

export interface CreatedToken {
  id: number
  token: string
  prefix: string
  scopes: Permission[]
  expires_at: number // s
}

export interface AuditEntry {
  id: number
  ts: number // ms
  user_id: number | null
  actor: string
  action: string
  target: string
  detail: unknown
  ip: string
  outcome: string
}

// --- radio -------------------------------------------------------------------

export type RadioConnState = 'disabled' | 'disconnected' | 'connecting' | 'syncing' | 'connected' | 'paused'

export interface DeviceInfo {
  firmware_ver_code: number
  max_contacts: number
  max_channels: number
  build_date: string
  model: string
  firmware_version: string
  client_repeat: boolean
  path_hash_mode: number
}

export interface SelfInfo {
  adv_type: number
  tx_power: number
  max_tx_power: number
  public_key: string
  lat: number
  lon: number
  multi_acks: number
  advert_loc_share: boolean
  telemetry_base: number
  telemetry_loc: number
  telemetry_env: number
  manual_add_contacts: boolean
  freq_khz: number
  bandwidth_hz: number
  sf: number
  cr: number
  name: string
}

export interface BattStorage {
  battery_mv: number
  storage_used_kb: number
  storage_total_kb: number
}

export interface RadioState {
  state: RadioConnState
  endpoint: string
  since: string // ISO
  error?: string
  device?: DeviceInfo
  self?: SelfInfo
  battery?: BattStorage
  last_rx_at?: string // ISO
  reconnects: number
}

export interface CoreStats {
  battery_mv: number
  uptime_secs: number
  err_flags: number
  queue_len: number
}

export interface RadioStatsBlock {
  noise_floor: number
  last_rssi: number
  last_snr: number
  tx_air_secs: number
  rx_air_secs: number
}

export interface PacketStatsBlock {
  recv: number
  sent: number
  sent_flood: number
  sent_direct: number
  recv_flood: number
  recv_direct: number
  recv_errors: number
}

export interface RadioStats {
  core?: CoreStats
  radio?: RadioStatsBlock
  packets?: PacketStatsBlock
}

/** One row of the demodulator SNR limit table (see lib/loraLimits.ts). */
export interface DecodeLimit {
  sf: number
  snr_limit_db: number
}

export interface RadioResponse {
  state: RadioState
  stats: RadioStats
  /** SNR limit at the radio's current spreading factor; null while it is not connected. Absent in cache entries built from WebSocket events: use decodeLimit(state.self.sf) in the UI. */
  decode_limit_db?: number | null
  decode_limits?: DecodeLimit[]
}

export interface RadioSample {
  ts: number // ms
  noise_floor: number | null
  last_rssi: number | null
  last_snr: number | null
  tx_air_secs: number | null
  rx_air_secs: number | null
  battery_mv: number | null
  data: RadioStats | null
}

/** PATCH /radio/config: send only the fields that changed. */
export interface RadioConfigPatch {
  name?: string
  lat?: number
  lon?: number
  tx_power?: number
  freq_khz?: number
  bandwidth_hz?: number
  sf?: number
  cr?: number
  client_repeat?: boolean
  manual_add_contacts?: boolean
  telemetry_base?: number
  telemetry_loc?: number
  telemetry_env?: number
  advert_loc_share?: boolean
  multi_acks?: number
  path_hash_mode?: number
}

export interface RadioAdvanced {
  tuning?: { rx_delay_base: number; airtime_factor: number }
  custom_vars?: Record<string, string> | unknown
  autoadd?: { config: number; max_hops: number }
  default_flood_scope?: string
  battery?: BattStorage
}

export interface ContactExport {
  hex: string
  uri: string
}

export interface LPPValue {
  channel: number
  type: number
  name: string
  value: unknown
  unit?: string
}

// --- contacts ----------------------------------------------------------------

export type NodeTypeName = 'chat' | 'repeater' | 'room' | 'sensor' | 'unknown'

export interface Contact {
  public_key: string
  name: string
  type: number
  type_name: NodeTypeName
  flags: number
  out_path_len: number // -1 = unknown (flood)
  out_path: string // hex, hop bytes concatenated
  last_advert: number // s (device clock)
  lat: number | null
  lon: number | null
  lastmod: number // s
  first_seen: number // s
  last_seen: number // s
  on_radio: boolean
  favorite: boolean
  blocked: boolean
  notes: string
  last_snr: number | null
  last_rssi: number | null
  last_hops: number | null
  has_saved_password: boolean
}

export interface ContactFilter {
  type?: number
  q?: string
  on_radio?: boolean
  seen_within?: string // Go duration, e.g. "24h"
  limit?: number
}

export interface ContactPatch {
  favorite?: boolean
  blocked?: boolean
  notes?: string
}

export interface AddContactRequest {
  public_key?: string
  name?: string
  type?: number
  uri?: string
}

export interface AdvertObservation {
  id: number
  public_key: string
  heard_at: number // ms
  advert_ts: number // s (sender clock)
  route_type: number
  path_len: number
  path: string // comma-separated hop hex
  hash_size: number
  snr: number | null
  rssi: number | null
}

export interface TelemetryPoint<T = unknown> {
  id: number
  public_key: string
  ts: number // ms
  kind: 'status' | 'lpp'
  data: T
}

export interface Neighbor {
  repeater_key: string
  neighbor: string // full key when resolved, else hex prefix
  snr: number | null
  heard_secs_ago: number | null
  ts: number // ms
  /** Radio spreading factor when the snapshot was stored; null on older rows. */
  sf: number | null
}

export interface RepeaterStatus {
  battery_mv: number
  tx_queue_len: number
  noise_floor: number
  last_rssi: number
  packets_recv: number
  packets_sent: number
  tx_air_secs: number
  uptime_secs: number
  sent_flood: number
  sent_direct: number
  recv_flood: number
  recv_direct: number
  err_events: number
  last_snr: number
  direct_dups: number
  flood_dups: number
  rx_air_secs?: number
  recv_errors?: number
  posted?: number
  post_push?: number
}

export interface LoginRequest {
  password: string
  use_saved: boolean
  save: boolean
}

export interface LoginResult {
  ok: boolean
  admin: boolean
  role: string
  permissions: number
  server_time: number // s
  firmware_level: number
}

export interface ACLEntry {
  prefix: string
  permissions: number
  role: string
}

export interface OwnerInfo {
  firmware_version: string
  name: string
  owner: string
}

export interface PathResult {
  public_key: string
  out_path: string[]
  in_path: string[]
  hash_size: number
}

export interface CliReply {
  reply: string
}

// --- channels ----------------------------------------------------------------

export interface Channel {
  id: number
  name: string
  hash: number
  radio_index: number | null
  muted: boolean
  flood_scope: string
  created_at: number // s
  secret?: string // hex, only when revealed or public
  public: boolean
}

// --- messages ----------------------------------------------------------------

export type MessageKind = 'dm' | 'channel'
export type MessageStatus = '' | 'received' | 'sending' | 'sent' | 'delivered' | 'failed'

export interface Message {
  id: number
  kind: MessageKind
  conversation: string // dm: contact key; channel: channel id as string
  direction: 'in' | 'out'
  sender_key: string
  sender_name: string
  text: string
  txt_type: number
  sender_timestamp: number // s (sender clock)
  received_at: number // ms
  snr: number | null
  rssi: number | null
  path_len: number | null
  path: string
  status: MessageStatus
  attempt: number
  sent_by_user_id: number | null
  heard_count: number
  /** Every known copy of the message and the relays it came through. */
  paths?: MessagePath[]
}

export interface Conversation {
  kind: MessageKind
  conversation: string
  last_id: number
  last_at: number // ms
  last_text: string
  last_sender: string
  count: number
  unread: number
}

export interface MessageFilter {
  kind?: MessageKind
  conversation?: string
  before?: number
  after?: number
  q?: string
  limit?: number
}

// --- packets -----------------------------------------------------------------

export interface Packet {
  id: number
  received_at: number // ms
  snr: number | null
  rssi: number | null
  raw: string // hex
  hash: string
  route_type: number
  payload_type: number // -1 = unparseable
  path_len: number
  path: string // comma-separated hop hex
  src_hash: string
  dst_hash: string
  decrypted: boolean
  summary: string
  message_id: number | null
  duplicate: boolean
  resolved?: PathHop[]
  /** Sender's public key, for verified adverts. */
  origin?: string
}

/** packet.rx WebSocket payload: a Packet plus decoded names. */
export interface PacketEvent extends Packet {
  route: string
  type: string
  hops: string[]
  hash_size: number
  detail?: unknown
}

export interface PacketFilter {
  before?: number
  hash?: string
  undecrypted?: boolean
  limit?: number
  since?: string
  type?: number[]
}

export interface PacketHeader {
  route: number
  type: number
  version: number
  has_transport: boolean
  transport: [number, number]
  path_len_byte: number
  path_hash_size: number
  path_hops: number
  hash: string
}

export interface Dissection {
  error?: string
  header?: PacketHeader
  route?: string
  type?: string
  path?: string[]
  payload?: string // hex
  fields?: Record<string, unknown>
}

export interface PacketDetail {
  packet: Packet
  decoded: Dissection
}

// --- diagnostics -------------------------------------------------------------

export interface TraceRequest {
  hops: string[]
  hash_size: number
  /** Key or hash prefix of the node being measured; a target with no `via` is recorded as a direct trace. */
  target?: string
  /** Relays before the target: the first hops of `hops`. */
  via?: string[]
}

export interface TraceResult {
  id: number
  ok: boolean
  path: string[]
  hash_size: number
  snrs: number[] | null
  duration_ms: number
  error?: string
  resolved?: PathHop[]
  /** Radio spreading factor when the trace was sent; null when unknown. */
  sf: number | null
  route: TraceRoute
}

export interface TraceRecord {
  id: number
  ts: number // ms
  user_id: number | null
  run_id: number | null
  hash_size: number
  path: string[]
  ok: boolean
  snrs: number[] | null
  duration_ms: number | null
  error: string
  /** Key or hash prefix of the node the trace was aimed at; "" when unknown. */
  target: string
  route: TraceRoute
  /** Relays before the target, in order, as hashes of hash_size bytes. */
  via: string[]
  /** Radio spreading factor when the trace was recorded; null on older rows. */
  sf: number | null
}

export interface DiscoverRequest {
  type_filter?: number // bitmask of 1<<adv_type; 0 = repeaters
  window_secs?: number
}

export interface DiscoverEntry {
  key: string
  type: string
  snr_them: number // SNR at which the responder heard us
  snr_us: number | null // SNR at which we heard them
  rssi_us: number | null
  name?: string
  public_key?: string
}

/** GET /radio/tx: the transmit pacing a request made now would meet. */
export interface TxState {
  /** Least time between two transmissions. */
  min_gap_ms: number
  /** When the next transmission may start (Unix ms); null when one could start now. */
  next_allowed_at: number | null
  /** Requests waiting for a slot. */
  queued: number
  /** How long a request made now would wait: time to the next slot plus min_gap_ms per queued request. */
  estimated_wait_ms: number
  /** Longest an interactive request waits; busy is true when estimated_wait_ms exceeds it, so a new request is refused. */
  queue_limit_ms: number
  busy: boolean
  /** The caller's allowance of transmissions per minute and how many they started in the last minute. */
  user_limit_per_minute: number
  user_used: number
}

/** Data of the node.request WebSocket event: a request was sent to a node. */
export interface NodeRequestEventData {
  public_key: string
  kind: ReplyKind
  answered: boolean
  at: number // ms
}

export interface DiagPolicy {
  min_spacing_secs: number
  max_traces: number
  allowed_cli: string[]
  running_id: number
}

/** What the pace meter draws, derived from TxState (GET /radio/tx). */
export interface TxPacing {
  next_slot_in_ms: number
  queued: number
  user_remaining_this_minute: number
  min_spacing_secs: number
}

export function txPacing(t: TxState): TxPacing {
  return {
    next_slot_in_ms: t.estimated_wait_ms,
    queued: t.queued,
    user_remaining_this_minute: Math.max(0, t.user_limit_per_minute - t.user_used),
    min_spacing_secs: t.min_gap_ms / 1000,
  }
}

export interface LinkTestParams {
  repeater: string
  target: string
  traces_a: number
  traces_b: number
  spacing_secs: number
  discover_wait_secs: number
  skip_cli: boolean
  no_clock_sync: boolean
  login: boolean
}

export interface RepeatTraceParams {
  hops: string[]
  hash_size: number
  count: number
  spacing_secs: number
}

export type DiagRunStatus = 'running' | 'done' | 'failed' | 'cancelled'

export interface DiagLogLine {
  ts: number // ms
  msg: string
}

export interface CLIResult {
  ts: number // ms
  command: string
  reply?: string
  error?: string
}

export interface TraceAttempt {
  ts: number // ms
  hash_size: number
  path: string[]
  ok: boolean
  snrs?: number[]
  rtt_ms: number
  error?: string
}

export interface HopStats {
  index: number
  median: number
  min: number
  max: number
  mean: number
  n: number
}

export interface MinMedMax {
  min: number
  median: number
  max: number
}

export interface TraceSummary {
  test: string
  attempts: number
  successes: number
  hop_stats: HopStats[]
  rtt_ms?: MinMedMax
}

export interface CliNeighbor {
  prefix: string
  age_s: number
  snr_db: number
}

export interface NeighborChange {
  added: string[]
  removed: string[]
  snr_changed: { prefix: string; snr_before: number; snr_after: number }[]
}

/** Status snapshot taken during a run: RepeaterStatus fields + ts, or an error. */
export type StatusSnapshot = (Partial<RepeaterStatus> & { ts?: number; error?: undefined }) | { error: string; ts?: number }

/** The free-form result object of a diagnostic run. Every key is optional
 * because runs persist partial results while in progress. */
export interface DiagRunResult {
  kind?: string
  log?: DiagLogLine[]
  error?: string
  // link_test
  companion?: { firmware: string; build: string; model: string }
  login?: LoginResult | { error: string }
  clock_sync?: CLIResult[]
  status_before?: StatusSnapshot
  status_after?: StatusSnapshot
  status_delta?: Record<string, number>
  cli?: CLIResult[]
  neighbors_before?: CliNeighbor[]
  neighbors_after?: CliNeighbor[]
  neighbors_change?: NeighborChange
  trace_a?: TraceAttempt[]
  trace_b?: TraceAttempt[]
  trace_hash_size?: number
  summary?: TraceSummary[]
  // repeat_trace
  attempts?: TraceAttempt[]
}

export interface DiagRun {
  id: number
  kind: 'link_test' | 'repeat_trace' | string
  params: LinkTestParams | RepeatTraceParams | Record<string, unknown>
  status: DiagRunStatus
  result: DiagRunResult | null
  user_id: number | null
  started_at: number // ms
  finished_at: number // ms, 0 while running
}

// --- topology ----------------------------------------------------------------

export interface TopoNode {
  id: string // full key, or "?<prefix>" for unresolved hops
  name: string
  type: NodeTypeName | string
  lat?: number
  lon?: number
  last_seen: number // s
  self?: boolean
  resolved: boolean
  degree: number
  relayed: number
}

export type EdgeSource = 'advert' | 'neighbor' | 'trace' | 'direct'

export interface TopoEdge {
  source: string
  target: string
  count: number
  last_seen: number // ms
  snr?: number
  sources: EdgeSource[]
  ambiguous?: boolean
}

export interface Topology {
  nodes: TopoNode[]
  edges: TopoEdge[]
  ambiguous_prefixes: Record<string, string[]> | null
}

// --- stats -------------------------------------------------------------------

export interface ContactTypeStats {
  total: number
  heard_1h: number
  heard_24h: number
  on_radio: number
}

export interface ActivityBucket {
  ts: number // ms
  count: number
  avg_snr: number | null
}

export interface StatsOverview {
  radio: RadioState
  db_bytes: number
  contacts: Partial<Record<NodeTypeName | '', ContactTypeStats>>
  messages_24h: { total: number; dm: number; channel: number }
  packets_24h: Record<string, number>
  activity: ActivityBucket[]
}

// --- integrations ------------------------------------------------------------

export type IntegrationType = 'webhook' | 'apprise' | 'mqtt' | 'community' | 'influxdb' | 'postgres'

/** Placeholder the server returns for stored secrets; send it back unchanged
 * to keep the stored value. */
export const REDACTED = '********'

export interface IntegrationCommon {
  events: string[]
  channels?: string[] // channel ids as strings; empty = all unmuted
}

export interface WebhookConfig extends IntegrationCommon {
  url: string
  secret?: string
}

export interface AppriseConfig extends IntegrationCommon {
  url: string
  urls?: string[]
  tag?: string
}

export interface MQTTConfig extends IntegrationCommon {
  broker: string
  username?: string
  password?: string
  client_id?: string
  topic_prefix?: string
  qos?: number
  insecure_skip_verify?: boolean
}

/** Publishes received packets to a MeshCore community broker. */
export interface CommunityConfig extends IntegrationCommon {
  broker: string
  iata: string
  topic_root?: string
  audience?: string
}

/** Metrics exporters receive time-series points, not events. */
export interface MetricsCommon {
  measurements?: string[] // empty = all
}

/** InfluxDB: bucket selects the v2 API (InfluxDB 2 and 3), database the v1 API. */
export interface InfluxConfig extends MetricsCommon {
  url: string
  org?: string
  bucket?: string
  database?: string
  token?: string
  username?: string
  password?: string
}

export interface PostgresConfig extends MetricsCommon {
  host: string
  port?: number
  database: string
  user: string
  password?: string
  sslmode?: 'disable' | 'require' | 'verify-ca' | 'verify-full'
  schema?: string
  table?: string
  timescale?: boolean
}

export type IntegrationConfig = WebhookConfig | AppriseConfig | MQTTConfig | CommunityConfig | InfluxConfig | PostgresConfig

export interface Integration {
  id: number
  type: IntegrationType
  name: string
  enabled: boolean
  config: IntegrationConfig
  created_at: number // s
  updated_at: number // s
  last_error: string
  last_ok_at: number // s, 0 = never
}

export interface IntegrationRequest {
  type: IntegrationType
  name: string
  enabled: boolean
  config: IntegrationConfig
}

export interface IntegrationEvents {
  events: string[]
  types: IntegrationType[]
  measurements?: string[]
}

// --- WebSocket ---------------------------------------------------------------

export interface WsEvent<T = unknown> {
  seq: number
  type: string
  ts: string // ISO
  data: T
}

export interface HelloData {
  radio: RadioState
  version: string
}

export interface StatusResultData {
  public_key: string
  status: RepeaterStatus
}

export interface TelemetryResultData {
  public_key: string
  values: LPPValue[]
}

export interface RepeaterCliEventData {
  public_key: string
  reply: string
  command?: string
  name?: string
  ts?: number
}

export interface DiagRunEventData {
  id: number
  status: DiagRunStatus
  result: DiagRunResult
}

export interface LogEventData {
  level: string
  msg: string
}

export interface AdvertHeardData {
  contact: Contact
  new: boolean
}

// --- paths and network health ------------------------------------------------

export interface PathHop {
  hash: string
  key?: string
  name?: string
  /** How the node was chosen among those sharing the hash. */
  by: 'unique' | 'link' | 'distance' | 'recent' | 'unknown'
  candidates?: { key: string; name: string }[]
}

export interface MessagePath {
  packet_id?: number
  received_at: number // ms
  snr: number | null
  rssi: number | null
  hops: PathHop[] | null
}

export interface DirectSignal {
  count: number
  last_at: number // ms
  last_snr: number
  last_rssi: number | null
  avg_snr: number
  min_snr: number
  max_snr: number
  series: { ts: number; snr: number; count: number }[]
}

export interface NodeActivity {
  id: string
  key?: string
  name: string
  ambiguous: boolean
  relayed: number
  relayed_1h: number
  relayed_24h: number
  last_relayed: number // ms
  /** Packets by hop distance of this node from the radio; 1 = heard it itself. */
  hops_away: Record<string, number>
  direct?: DirectSignal
  /** Set for nodes that are known contacts. */
  reachability?: ReachabilityBrief
}

export type ReachabilityState = 'answering' | 'heard_not_answering' | 'silent' | 'never_replied'
export type ReplyKind = 'status' | 'telemetry' | 'neighbours' | 'login' | 'cli' | 'trace' | 'owner' | 'acl' | 'path'

/** The part of the reachability summary a list row needs. Times are Unix ms. */
export interface ReachabilityBrief {
  state: ReachabilityState
  /** When the state began (the moment the better state's window ran out); null when not derivable. */
  since: number | null
  last_reply_at: number | null
  last_reply_kind?: ReplyKind
  /** Any packet or advert heard from the node, or a reply. */
  last_heard_at: number | null
  /** The repeater poll interval; null when HopLight does not poll this node. */
  expected_interval_secs: number | null
  /** A reply counts as current within this many seconds (2x the interval, or 3600). */
  reply_window_secs: number
  /** Requests HopLight sent that nobody answered since the latest reply (all of them when there has been none). 0 when it has not asked. With state never_replied: > 0 means asked and unanswered, 0 means not asked. */
  attempts_since_reply: number
  /** When HopLight last sent the node a request of any kind, answered or not; null when never. Unix ms. */
  last_attempt_at: number | null
}

/** GET /contacts/{key}/reachability */
export interface Reachability extends ReachabilityBrief {
  public_key: string
  last_advert_at: number | null
  route: 'direct' | 'remote' | 'unknown'
  /** Relay count behind route; null when unknown. */
  hops: number | null
  /** out_path = the stored route; last_hops = hop count of the last packet heard; '' = unknown. */
  route_source: 'out_path' | 'last_hops' | ''
  /** As the radio stores it: hop count in the low 6 bits, hash size - 1 in the top 2; -1 unknown. */
  out_path_len: number
  out_path: string
  hash_size: number
  /** Stored out path, first relay out of this radio first, names where resolvable. */
  path: PathHop[]
  last_hops: number | null
  /** The stored out path and last_hops give different hop counts. */
  path_disagrees: boolean
  has_saved_password: boolean
  /** Positive: the node's clock is ahead of the server's. */
  clock_skew_secs: number | null
  clock_status?: NodeClock['status']
}

export interface NodeClock {
  public_key: string
  name: string
  type: string
  skew_secs: number
  status: 'ok' | 'drift' | 'wrong' | 'unset'
  heard_at: number // ms
  advert_ts: number // s
  adverts: number
  went_back: boolean
}

export interface Echo {
  hash: string
  packet_id: number
  first_at: number // ms
  spread_ms: number
  copies: number
  paths: number
  payload_type: number
  summary: string
}

export interface HeardNode {
  key: string
  name: string
  type: string
  lat: number
  lon: number
  km: number
  bearing: number // degrees clockwise from north
  count: number
  avg_snr: number
  best_snr: number
  last_at: number // ms
}

export interface Coverage {
  has_position: boolean
  nodes: HeardNode[]
  unplaced: number
}

export interface LinkEnd {
  id: string
  name: string
}

export interface LinkDirection {
  snr: number
  count: number
  last_at: number
  sources: string[]
}

export interface Link {
  a: LinkEnd
  b: LinkEnd
  ab: LinkDirection // b hearing a
  ba: LinkDirection // a hearing b
  delta: number
  uncertain?: boolean
}

export interface Links {
  links: Link[]
  one_way: number
}

export interface SharedPrefix {
  prefix: string
  nodes: { key: string; name: string }[]
  heard: number
}

export interface HashWidth {
  bytes: number
  shared: number
  groups: SharedPrefix[]
  hops: number
  ambiguous: number
  unknown: number
}

export interface Collisions {
  repeaters: number
  widths: HashWidth[]
}

/** One measurement of a repeater's link to another node (GET /contacts/{key}/links).
 * source "neighbours": the repeater's neighbour table; rx_snr is how the repeater
 * heard the peer, ts when it heard it. source "trace": a trace from the companion;
 * tx_snr is how the peer heard the repeater, rx_snr how the repeater heard the
 * peer, either absent when that direction was not measured. peer "" is the
 * companion radio.
 * route "direct": no relay before the repeater (always so for neighbours).
 * route "remote": the trace reached the repeater through the relays in via (in
 * path order; a key when known, else a hash), so this is a link of a repeater
 * reached through relays. from and to are the segment's ends: "companion", a key
 * or a hash; path order for traces, neighbour then repeater for neighbours. */
export type LinkRoute = 'direct' | 'remote'
export interface LinkSample {
  ts: number
  peer: string
  source: 'neighbours' | 'trace'
  ok: boolean
  tx_snr?: number
  rx_snr?: number
  route: LinkRoute
  via: string[]
  from: string
  to: string
  /** Radio spreading factor in force when the sample was recorded; null on older rows. Margin = snr - decodeLimit(sf). */
  sf: number | null
}

/** How a stored trace reached its target; "unknown" for traces stored before
 * routes were recorded. */
export type TraceRoute = 'unknown' | LinkRoute
export type MarkerKind = 'antenna' | 'power' | 'firmware' | 'config' | 'note'

/** An operator-recorded event on a node's timeline (GET /contacts/{key}/markers). Times are RFC 3339. */
export interface Marker {
  id: number
  public_key: string
  at: string
  kind: MarkerKind
  label: string // at most 80 characters
  note: string // at most 1000 bytes
  /** Snapshot taken when the marker was made, e.g. {snr_db, rssi_dbm} for an aiming position. At most 2048 bytes of JSON. */
  readings?: Record<string, unknown>
  created_by: number | null
  created_at: string
}

export interface MarkerCreate {
  at?: string // default: now
  kind: MarkerKind
  label: string
  note?: string
  readings?: Record<string, unknown>
}

export type MarkerPatch = Partial<Pick<MarkerCreate, 'at' | 'kind' | 'label' | 'note'>>
