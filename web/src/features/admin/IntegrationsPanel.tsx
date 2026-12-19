// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { Pencil, Plug, Plus, Send, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../api/client'
import { useChannels } from '../../api/hooks'
import { qk } from '../../api/queryKeys'
import {
  REDACTED,
  type AppriseConfig,
  type CommunityConfig,
  type Integration,
  type IntegrationConfig,
  type IntegrationRequest,
  type IntegrationType,
  type InfluxConfig,
  type MQTTConfig,
  type PostgresConfig,
  type WebhookConfig,
} from '../../api/types'
import { Badge } from '../../components/Badge'
import { Button, IconButton } from '../../components/Button'
import { Card } from '../../components/Card'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { EmptyState } from '../../components/EmptyState'
import { ErrorBox } from '../../components/ErrorBox'
import { Checkbox, Field, Input, Select, Switch, Textarea } from '../../components/Field'
import { Modal } from '../../components/Modal'
import { RelativeTime } from '../../components/RelativeTime'
import { LoadingBlock } from '../../components/Spinner'
import { Table, TableContainer, TBody, Td, Th, THead, Tr } from '../../components/Table'
import { errorMessage, useToast } from '../../components/Toast'

const EVENT_HINTS: Record<string, string> = {
  'message.dm': 'Incoming direct message',
  'message.channel': 'Incoming channel message',
  'node.new': 'A node is heard for the first time',
  'radio.status': 'Radio connection state changes',
  'packet.rx': 'Every received packet (high volume)',
  'diag.finished': 'A diagnostic run finished',
}

const TYPE_LABEL: Record<IntegrationType, string> = {
  webhook: 'Webhook',
  apprise: 'Apprise',
  mqtt: 'MQTT',
  community: 'Community feed',
  influxdb: 'InfluxDB (metrics)',
  postgres: 'PostgreSQL (metrics)',
}

const MEASUREMENT_HINTS: Record<string, string> = {
  radio: 'Your radio: noise, battery, airtime, packet counters (every minute)',
  radio_state: 'Your radio: connected or not, reconnects',
  packet: 'Every packet heard: type, route, relaying repeater, SNR, RSSI (high volume)',
  message: 'Every message stored: kind, direction, SNR, hops',
  dm_delivery: 'Outgoing direct messages: delivered or failed, attempts',
  trace: 'Trace outcomes and duration',
  trace_hop: 'SNR at each hop of a trace',
  repeater_status: 'Status a repeater or room server reports: battery, noise, airtime, counters',
  telemetry: 'Sensor values a node reports',
  nodes_heard: 'Nodes heard in the last hour, day and week, by type (every minute)',
}

const isMetrics = (t: IntegrationType) => t === 'influxdb' || t === 'postgres'

/** Form state for one integration; secrets are tracked separately so the
 * redaction placeholder can be sent back to keep the stored value. */
interface FormState {
  type: IntegrationType
  name: string
  enabled: boolean
  events: string[]
  channels: string[]
  url: string
  urls: string
  tag: string
  broker: string
  iata: string
  topic_root: string
  audience: string
  username: string
  client_id: string
  topic_prefix: string
  qos: number
  insecure: boolean
  // Metrics exporters.
  measurements: string[]
  influxApi: 'v2' | 'v1'
  org: string
  bucket: string
  database: string
  host: string
  port: string
  sslmode: NonNullable<PostgresConfig['sslmode']>
  schema: string
  table: string
  timescale: boolean
  /** New secret/password typed by the user ('' = untouched). */
  secret: string
  /** A secret is stored server-side (came back redacted). */
  hasStoredSecret: boolean
  clearSecret: boolean
}

export function emptyForm(type: IntegrationType = 'webhook'): FormState {
  return {
    type,
    name: '',
    enabled: true,
    events: ['message.dm'],
    channels: [],
    url: '',
    urls: '',
    tag: '',
    broker: '',
    iata: '',
    topic_root: '',
    audience: '',
    username: '',
    client_id: '',
    topic_prefix: '',
    qos: 0,
    insecure: false,
    measurements: [],
    influxApi: 'v2',
    org: '',
    bucket: '',
    database: '',
    host: '',
    port: '',
    sslmode: 'require',
    schema: '',
    table: '',
    timescale: false,
    secret: '',
    hasStoredSecret: false,
    clearSecret: false,
  }
}

function formFrom(i: Integration): FormState {
  const f = emptyForm(i.type)
  const c = i.config as Partial<WebhookConfig & AppriseConfig & MQTTConfig & CommunityConfig & Omit<InfluxConfig, 'url'> & Omit<PostgresConfig, 'host' | 'database' | 'user'>> &
    Partial<Pick<PostgresConfig, 'host' | 'user'>> & { database?: string }
  const stored = i.type === 'mqtt' || i.type === 'postgres' ? c.password : i.type === 'webhook' ? c.secret : i.type === 'influxdb' ? (c.token ?? c.password) : undefined
  return {
    ...f,
    name: i.name,
    enabled: i.enabled,
    events: c.events ?? [],
    channels: c.channels ?? [],
    url: c.url ?? '',
    urls: (c.urls ?? []).join('\n'),
    tag: c.tag ?? '',
    broker: c.broker ?? '',
    iata: c.iata ?? '',
    topic_root: c.topic_root ?? '',
    audience: c.audience ?? '',
    client_id: c.client_id ?? '',
    topic_prefix: c.topic_prefix ?? '',
    qos: c.qos ?? 0,
    insecure: !!c.insecure_skip_verify,
    measurements: c.measurements ?? [],
    influxApi: c.database && i.type === 'influxdb' ? 'v1' : 'v2',
    org: c.org ?? '',
    bucket: c.bucket ?? '',
    database: c.database ?? '',
    host: c.host ?? '',
    port: c.port ? String(c.port) : '',
    sslmode: c.sslmode ?? 'require',
    schema: c.schema ?? '',
    table: c.table ?? '',
    timescale: !!c.timescale,
    username: c.username ?? c.user ?? '',
    hasStoredSecret: !!stored,
  }
}

/** The secret value to send: a new value, the placeholder (keep), or empty (clear). */
const MAX_REGION = 32
const MAX_TOPIC_ROOT = 64
/** MQTT topic levels: no wildcard, separator or control character. */
const TOPIC_LEVEL = /^[^#+/\p{Cc}]+$/u

/** A community region is one topic level: any name up to 32 characters. */
export function isValidRegion(region: string): boolean {
  const r = region.trim()
  return r.length <= MAX_REGION && TOPIC_LEVEL.test(r)
}

/** An empty topic root means the default; otherwise non-empty levels joined by "/". */
export function isValidTopicRoot(root: string): boolean {
  const r = root.trim()
  return r === '' || (r.length <= MAX_TOPIC_ROOT && r.split('/').every((level) => TOPIC_LEVEL.test(level)))
}

export function secretToSend(f: Pick<FormState, 'secret' | 'hasStoredSecret' | 'clearSecret'>): string | undefined {
  if (f.secret) return f.secret
  if (f.hasStoredSecret && !f.clearSecret) return REDACTED
  return undefined
}

export function buildConfig(f: FormState): IntegrationConfig {
  const common = { events: f.events, ...(f.channels.length ? { channels: f.channels } : {}) }
  const secret = secretToSend(f)
  switch (f.type) {
    case 'webhook':
      return { ...common, url: f.url.trim(), ...(secret ? { secret } : {}) }
    case 'apprise': {
      const urls = f.urls
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean)
      return { ...common, url: f.url.trim(), ...(urls.length ? { urls } : {}), ...(f.tag.trim() ? { tag: f.tag.trim() } : {}) }
    }
    case 'community':
      // The server sets the events: a feed carries packets only.
      return { events: ['packet.rx'], broker: f.broker.trim(), iata: f.iata.trim().toUpperCase(), ...(f.topic_root.trim() ? { topic_root: f.topic_root.trim() } : {}), ...(f.audience.trim() ? { audience: f.audience.trim() } : {}) }
    case 'mqtt':
      return {
        ...common,
        broker: f.broker.trim(),
        ...(f.username ? { username: f.username } : {}),
        ...(secret ? { password: secret } : {}),
        ...(f.client_id.trim() ? { client_id: f.client_id.trim() } : {}),
        ...(f.topic_prefix.trim() ? { topic_prefix: f.topic_prefix.trim() } : {}),
        ...(f.qos ? { qos: f.qos } : {}),
        ...(f.insecure ? { insecure_skip_verify: true } : {}),
      }
    case 'influxdb': {
      const m = f.measurements.length ? { measurements: f.measurements } : {}
      if (f.influxApi === 'v2') return { ...m, url: f.url.trim(), bucket: f.bucket.trim(), ...(f.org.trim() ? { org: f.org.trim() } : {}), ...(secret ? { token: secret } : {}) }
      // v1: a username means basic auth; otherwise the secret is a token.
      const user = f.username.trim()
      return { ...m, url: f.url.trim(), database: f.database.trim(), ...(user ? { username: user } : {}), ...(secret ? (user ? { password: secret } : { token: secret }) : {}) }
    }
    case 'postgres':
      return {
        ...(f.measurements.length ? { measurements: f.measurements } : {}),
        host: f.host.trim(),
        ...(f.port.trim() ? { port: Number(f.port) } : {}),
        database: f.database.trim(),
        user: f.username.trim(),
        ...(secret ? { password: secret } : {}),
        sslmode: f.sslmode,
        ...(f.schema.trim() ? { schema: f.schema.trim() } : {}),
        ...(f.table.trim() ? { table: f.table.trim() } : {}),
        ...(f.timescale ? { timescale: true } : {}),
      }
  }
}

function SecretField({ f, set, label }: { f: FormState; set: (p: Partial<FormState>) => void; label: string }) {
  return (
    <div className="space-y-2">
      <Field label={label} hint={f.hasStoredSecret ? 'A value is stored. Leave blank to keep it unchanged; type a new one to replace it.' : 'Optional.'}>
        {(id, d) => (
          <Input
            id={id}
            aria-describedby={d}
            type="password"
            autoComplete="new-password"
            placeholder={f.hasStoredSecret ? '•••••••• (unchanged)' : ''}
            value={f.secret}
            disabled={f.clearSecret}
            onChange={(e) => set({ secret: e.target.value })}
          />
        )}
      </Field>
      {f.hasStoredSecret && <Checkbox label={`Remove the stored ${label.toLowerCase()}`} checked={f.clearSecret} onChange={(v) => set({ clearSecret: v, secret: '' })} />}
    </div>
  )
}

function IntegrationModal({ editing, onClose }: { editing: Integration | 'new'; onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const meta = useQuery({ queryKey: qk.integrationEvents, queryFn: api.integrationEvents, staleTime: Infinity })
  const channels = useChannels()
  const [f, setF] = useState<FormState>(() => (editing === 'new' ? emptyForm() : formFrom(editing)))
  const set = (p: Partial<FormState>) => setF((x) => ({ ...x, ...p }))
  const m = useMutation({
    mutationFn: () => {
      const body: IntegrationRequest = { type: f.type, name: f.name.trim(), enabled: f.enabled, config: buildConfig(f) }
      return editing === 'new' ? api.createIntegration(body) : api.updateIntegration(editing.id, body)
    },
    onSuccess: () => {
      toast.success(editing === 'new' ? 'Integration created' : 'Integration saved')
      void qc.invalidateQueries({ queryKey: qk.integrations })
      onClose()
    },
  })
  const types = meta.data?.types ?? (['webhook', 'apprise', 'mqtt', 'community', 'influxdb', 'postgres'] as IntegrationType[])
  const events = meta.data?.events ?? Object.keys(EVENT_HINTS)
  const measurements = meta.data?.measurements ?? Object.keys(MEASUREMENT_HINTS)
  const metrics = isMetrics(f.type)
  const toggleIn = (list: string[], v: string, on: boolean) => (on ? [...list, v] : list.filter((x) => x !== v))
  const feed = f.type === 'community'
  const valid = feed
    ? f.name.trim() && f.broker.trim() && isValidRegion(f.iata) && isValidTopicRoot(f.topic_root)
    : f.type === 'influxdb'
      ? f.name.trim() && f.url.trim() && (f.influxApi === 'v2' ? f.bucket.trim() : f.database.trim())
      : f.type === 'postgres'
        ? f.name.trim() && f.host.trim() && f.database.trim() && f.username.trim() && (!f.port.trim() || /^\d{1,5}$/.test(f.port.trim()))
        : f.name.trim() && f.events.length > 0 && (f.type === 'mqtt' ? f.broker.trim() : f.url.trim())
  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={editing === 'new' ? 'New integration' : `Edit ${editing.name}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={m.isPending} disabled={!valid} onClick={() => m.mutate()}>
            {editing === 'new' ? 'Create' : 'Save'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Type" hint={editing !== 'new' ? 'The type cannot be changed.' : undefined}>
            {(id, d) => (
              <Select id={id} aria-describedby={d} value={f.type} disabled={editing !== 'new'} onChange={(e) => set({ type: e.target.value as IntegrationType })}>
                {types.map((t) => (
                  <option key={t} value={t}>
                    {TYPE_LABEL[t] ?? t}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Name">{(id) => <Input id={id} maxLength={80} value={f.name} onChange={(e) => set({ name: e.target.value })} data-autofocus />}</Field>
        </div>
        <div className="flex items-center gap-2">
          <Switch checked={f.enabled} onChange={(v) => set({ enabled: v })} label="Enabled" />
          <span className="text-sm text-zinc-300">Enabled</span>
        </div>

        {f.type === 'webhook' && (
          <>
            <Field label="URL" hint="HTTPS endpoint that receives a JSON POST per event.">
              {(id, d) => <Input id={id} aria-describedby={d} type="url" placeholder="https://example.com/hooks/hoplight" value={f.url} onChange={(e) => set({ url: e.target.value })} />}
            </Field>
            <SecretField f={f} set={set} label="Signing secret" />
            <div className="rounded-md border border-zinc-800 bg-zinc-950 p-3 text-xs text-zinc-400">
              <p className="mb-1 font-medium text-zinc-300">Verifying deliveries</p>
              <p>
                With a secret set, each request carries <code className="font-mono text-zinc-200">X-HopLight-Timestamp</code> (Unix seconds) and{' '}
                <code className="font-mono text-zinc-200">X-HopLight-Signature: sha256=HMAC_SHA256(secret, "&lt;X-HopLight-Timestamp&gt;.&lt;body&gt;")</code> in hex. Recompute it over the raw
                body, compare in constant time and reject old timestamps to stop replays. <code className="font-mono text-zinc-200">X-HopLight-Event</code> and{' '}
                <code className="font-mono text-zinc-200">X-HopLight-Delivery</code> identify the event and delivery.
              </p>
            </div>
          </>
        )}
        {f.type === 'apprise' && (
          <>
            <Field label="Apprise API URL" hint="Stateful: http://apprise:8000/notify/<config-key>. Stateless: http://apprise:8000/notify plus target URLs below.">
              {(id, d) => <Input id={id} aria-describedby={d} type="url" value={f.url} onChange={(e) => set({ url: e.target.value })} />}
            </Field>
            <Field label="Target URLs (stateless mode)" hint="One apprise:// style URL per line. Leave empty for stateful configs.">
              {(id, d) => <Textarea id={id} aria-describedby={d} rows={3} className="font-mono text-xs" value={f.urls} onChange={(e) => set({ urls: e.target.value })} />}
            </Field>
            <Field label="Tag" hint="Optional Apprise tag filter.">
              {(id, d) => <Input id={id} aria-describedby={d} value={f.tag} onChange={(e) => set({ tag: e.target.value })} />}
            </Field>
          </>
        )}
        {f.type === 'mqtt' && (
          <>
            <Field label="Broker" hint="tcp://host:1883 or ssl://host:8883">
              {(id, d) => <Input id={id} aria-describedby={d} placeholder="tcp://mqtt.lan:1883" value={f.broker} onChange={(e) => set({ broker: e.target.value })} />}
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Username">{(id) => <Input id={id} autoComplete="off" value={f.username} onChange={(e) => set({ username: e.target.value })} />}</Field>
              <SecretField f={f} set={set} label="Password" />
              <Field label="Client ID" hint="Default: hoplight-<random>">
                {(id, d) => <Input id={id} aria-describedby={d} value={f.client_id} onChange={(e) => set({ client_id: e.target.value })} />}
              </Field>
              <Field label="Topic prefix" hint="Default: hoplight (e.g. hoplight/message/dm)">
                {(id, d) => <Input id={id} aria-describedby={d} value={f.topic_prefix} onChange={(e) => set({ topic_prefix: e.target.value })} />}
              </Field>
              <Field label="QoS">
                {(id) => (
                  <Select id={id} value={f.qos} onChange={(e) => set({ qos: Number(e.target.value) })}>
                    <option value={0}>0 (at most once)</option>
                    <option value={1}>1 (at least once)</option>
                    <option value={2}>2 (exactly once)</option>
                  </Select>
                )}
              </Field>
            </div>
            <Checkbox label="Skip TLS certificate verification" hint="Only for brokers with self-signed certificates on a trusted network." checked={f.insecure} onChange={(v) => set({ insecure: v })} />
          </>
        )}

        {feed && (
          <>
            <Field label="Broker" hint="wss://host:port, as your community publishes it.">
              {(id, d) => <Input id={id} aria-describedby={d} placeholder="wss://mqtt1.meshcore.ca:443" value={f.broker} onChange={(e) => set({ broker: e.target.value })} />}
            </Field>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Region" hint="Usually a three-letter airport code, for example YHZ. No # + or /.">
                {(id, d) => <Input id={id} aria-describedby={d} maxLength={MAX_REGION} pattern="[^#+/]+" className="uppercase" value={f.iata} onChange={(e) => set({ iata: e.target.value })} />}
              </Field>
              <Field label="Topic root" hint="Default: meshcore. Levels are separated by /, with no # or +.">
                {(id, d) => <Input id={id} aria-describedby={d} placeholder="meshcore" maxLength={MAX_TOPIC_ROOT} pattern="[^#+]+" value={f.topic_root} onChange={(e) => set({ topic_root: e.target.value })} />}
              </Field>
              <Field label="Token audience" hint="Default: the broker host.">
                {(id, d) => <Input id={id} aria-describedby={d} value={f.audience} onChange={(e) => set({ audience: e.target.value })} />}
              </Field>
            </div>
            <div className="rounded-md border border-zinc-800 bg-zinc-950 p-3 text-xs text-zinc-400">
              <p className="mb-1 font-medium text-zinc-300">This publishes to a public service</p>
              <p>
                Every packet your radio hears is sent with its signal reading, plus your radio&apos;s name, public key, model, firmware and radio settings. The radio signs the login; its private key stays
                on it. The test button logs in and publishes nothing.
              </p>
            </div>
          </>
        )}

        {f.type === 'influxdb' && (
          <>
            <Field label="InfluxDB URL" hint="Base URL of the server, for example http://influxdb:8086. HopLight adds the write path.">
              {(id, d) => <Input id={id} aria-describedby={d} type="url" placeholder="http://influxdb:8086" value={f.url} onChange={(e) => set({ url: e.target.value })} />}
            </Field>
            <Field label="API">
              {(id) => (
                <Select id={id} value={f.influxApi} onChange={(e) => set({ influxApi: e.target.value as 'v2' | 'v1' })}>
                  <option value="v2">InfluxDB 2 or 3: bucket and token</option>
                  <option value="v1">InfluxDB 1: database</option>
                </Select>
              )}
            </Field>
            {f.influxApi === 'v2' ? (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Bucket" hint="InfluxDB 3: the database name.">
                  {(id, d) => <Input id={id} aria-describedby={d} value={f.bucket} onChange={(e) => set({ bucket: e.target.value })} />}
                </Field>
                <Field label="Organisation" hint="InfluxDB 2 only; InfluxDB 3 ignores it.">
                  {(id, d) => <Input id={id} aria-describedby={d} value={f.org} onChange={(e) => set({ org: e.target.value })} />}
                </Field>
                <SecretField f={f} set={set} label="Token" />
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Database">{(id) => <Input id={id} value={f.database} onChange={(e) => set({ database: e.target.value })} />}</Field>
                <Field label="Username" hint="Leave empty to authenticate with a token instead.">
                  {(id, d) => <Input id={id} aria-describedby={d} autoComplete="off" value={f.username} onChange={(e) => set({ username: e.target.value })} />}
                </Field>
                <SecretField f={f} set={set} label={f.username.trim() ? 'Password' : 'Token'} />
              </div>
            )}
            <p className="text-xs text-zinc-400">
              Measurements are named <code className="font-mono text-zinc-200">hoplight_radio</code>, <code className="font-mono text-zinc-200">hoplight_packet</code> and so on. The test button
              writes one point to <code className="font-mono text-zinc-200">hoplight_test</code>.
            </p>
          </>
        )}
        {f.type === 'postgres' && (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Host">{(id) => <Input id={id} placeholder="postgres.db.svc" value={f.host} onChange={(e) => set({ host: e.target.value })} />}</Field>
              <Field label="Port" hint="Default 5432.">
                {(id, d) => <Input id={id} aria-describedby={d} inputMode="numeric" value={f.port} onChange={(e) => set({ port: e.target.value })} />}
              </Field>
              <Field label="Database">{(id) => <Input id={id} value={f.database} onChange={(e) => set({ database: e.target.value })} />}</Field>
              <Field label="User">{(id) => <Input id={id} autoComplete="off" value={f.username} onChange={(e) => set({ username: e.target.value })} />}</Field>
              <SecretField f={f} set={set} label="Password" />
              <Field label="TLS">
                {(id) => (
                  <Select id={id} value={f.sslmode} onChange={(e) => set({ sslmode: e.target.value as FormState['sslmode'] })}>
                    <option value="require">require (encrypted, certificate not checked)</option>
                    <option value="verify-ca">verify-ca</option>
                    <option value="verify-full">verify-full</option>
                    <option value="disable">disable</option>
                  </Select>
                )}
              </Field>
              <Field label="Schema" hint="Default public.">
                {(id, d) => <Input id={id} aria-describedby={d} value={f.schema} onChange={(e) => set({ schema: e.target.value })} />}
              </Field>
              <Field label="Table" hint="Default hoplight_metrics. Created if missing.">
                {(id, d) => <Input id={id} aria-describedby={d} value={f.table} onChange={(e) => set({ table: e.target.value })} />}
              </Field>
            </div>
            <Checkbox
              label="Make the table a TimescaleDB hypertable"
              hint="The timescaledb extension must already be installed in the database."
              checked={f.timescale}
              onChange={(v) => set({ timescale: v })}
            />
            <div className="rounded-md border border-zinc-800 bg-zinc-950 p-3 text-xs text-zinc-400">
              <p className="mb-1 font-medium text-zinc-300">One row per value</p>
              <p>
                Columns: <code className="font-mono text-zinc-200">time, measurement, field, value, tags</code> (tags is jsonb). For example, your radio&apos;s noise floor:{' '}
                <code className="font-mono text-zinc-200">SELECT time, value FROM hoplight_metrics WHERE measurement = &apos;radio&apos; AND field = &apos;noise_floor_dbm&apos;</code>. HopLight
                does not delete old rows. The test button connects and creates the table.
              </p>
            </div>
          </>
        )}
        {metrics && (
          <fieldset>
            <legend className="mb-1 text-xs font-medium text-zinc-300">Measurements</legend>
            <p className="mb-1.5 text-xs text-zinc-400">None selected = all of them.</p>
            <div className="grid gap-2 sm:grid-cols-2">
              {measurements.map((ms) => (
                <Checkbox
                  key={ms}
                  label={<span className="font-mono text-xs">{ms}</span>}
                  hint={MEASUREMENT_HINTS[ms]}
                  checked={f.measurements.includes(ms)}
                  onChange={(v) => set({ measurements: toggleIn(f.measurements, ms, v) })}
                />
              ))}
            </div>
            <p className="mt-2 text-xs text-zinc-400">
              Repeater status and telemetry are recorded whenever someone requests them; set <code className="font-mono text-zinc-200">HOPLIGHT_REPEATER_POLL</code> to request them from
              favourite repeaters on a schedule.
            </p>
          </fieldset>
        )}

        {!feed && !metrics && (
        <fieldset>
          <legend className="mb-1.5 text-xs font-medium text-zinc-300">Events</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {events.map((ev) => (
              <Checkbox key={ev} label={<span className="font-mono text-xs">{ev}</span>} hint={EVENT_HINTS[ev]} checked={f.events.includes(ev)} onChange={(v) => set({ events: toggleIn(f.events, ev, v) })} />
            ))}
          </div>
        </fieldset>
        )}
        {!feed && !metrics && f.events.includes('message.channel') && (
          <fieldset>
            <legend className="mb-1 text-xs font-medium text-zinc-300">Channels</legend>
            <p className="mb-1.5 text-xs text-zinc-400">None selected = every unmuted channel.</p>
            <div className="grid gap-2 sm:grid-cols-3">
              {(channels.data ?? []).map((ch) => (
                <Checkbox key={ch.id} label={ch.name} checked={f.channels.includes(String(ch.id))} onChange={(v) => set({ channels: toggleIn(f.channels, String(ch.id), v) })} />
              ))}
            </div>
          </fieldset>
        )}
        <p className="text-xs text-zinc-400">
          Targets on private or LAN addresses are blocked by the egress policy unless the server sets <code className="font-mono text-zinc-200">HOPLIGHT_EGRESS_ALLOW</code> to the
          permitted CIDR ranges.
        </p>
        <ErrorBox error={m.error} title="Not saved" />
      </div>
    </Modal>
  )
}

function targetOf(i: Integration): string {
  if (i.type === 'postgres') {
    const p = i.config as PostgresConfig
    return `${p.host}${p.port ? `:${p.port}` : ''}/${p.database}`
  }
  const c = i.config as Partial<WebhookConfig & MQTTConfig>
  return (i.type === 'mqtt' || i.type === 'community' ? c.broker : c.url) ?? ''
}

export function IntegrationsPanel() {
  const qc = useQueryClient()
  const toast = useToast()
  const q = useQuery({ queryKey: qk.integrations, queryFn: api.integrations })
  const [editing, setEditing] = useState<Integration | 'new' | null>(null)
  const [deleting, setDeleting] = useState<Integration | null>(null)
  const invalidate = () => qc.invalidateQueries({ queryKey: qk.integrations })
  const test = useMutation({
    mutationFn: (id: number) => api.testIntegration(id),
    onSuccess: () => toast.success('Test delivered'),
    onError: (e) => toast.error('Test delivery failed', errorMessage(e)),
    onSettled: () => void invalidate(),
  })
  const toggle = useMutation({
    mutationFn: (i: Integration) => api.updateIntegration(i.id, { type: i.type, name: i.name, enabled: !i.enabled, config: i.config }),
    onSuccess: () => void invalidate(),
    onError: (e) => toast.error('Update failed', e),
  })
  const del = useMutation({
    mutationFn: (id: number) => api.deleteIntegration(id),
    onSuccess: () => {
      toast.success('Integration deleted')
      void invalidate()
    },
    onError: (e) => toast.error('Delete failed', e),
    onSettled: () => setDeleting(null),
  })
  return (
    <Card
      title="Integrations"
      subtitle="Forward mesh events to webhooks, Apprise or MQTT, and feed community analyzers"
      flush
      actions={
        <Button size="sm" variant="primary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setEditing('new')}>
          New integration
        </Button>
      }
    >
      {q.isLoading ? (
        <LoadingBlock />
      ) : q.error ? (
        <div className="p-4">
          <ErrorBox error={q.error} title="Integrations unavailable" />
        </div>
      ) : !q.data?.length ? (
        <EmptyState icon={<Plug className="h-6 w-6" />} title="No integrations" hint="Send incoming messages, new nodes or radio status changes to other systems." />
      ) : (
        <TableContainer label="Integrations">
          <Table>
            <THead>
              <tr>
                <Th>Enabled</Th>
                <Th>Name</Th>
                <Th>Type</Th>
                <Th>Target</Th>
                <Th>Events</Th>
                <Th>Last success</Th>
                <Th>Last error</Th>
                <Th className="w-28">
                  <span className="sr-only">Actions</span>
                </Th>
              </tr>
            </THead>
            <TBody>
              {q.data.map((i) => (
                <Tr key={i.id}>
                  <Td>
                    <Switch checked={i.enabled} onChange={() => toggle.mutate(i)} label={`${i.enabled ? 'Disable' : 'Enable'} ${i.name}`} disabled={toggle.isPending} />
                  </Td>
                  <Td className="font-medium">{i.name}</Td>
                  <Td>
                    <Badge tone="sky">{TYPE_LABEL[i.type] ?? i.type}</Badge>
                  </Td>
                  <Td className="max-w-56 truncate font-mono text-xs text-zinc-400" title={targetOf(i)}>
                    {targetOf(i)}
                  </Td>
                  <Td>
                    <div className="flex flex-wrap gap-1">
                      {isMetrics(i.type) ? (
                        <Badge>{(i.config as InfluxConfig).measurements?.length ? `${(i.config as InfluxConfig).measurements!.length} measurements` : 'all measurements'}</Badge>
                      ) : (
                        ('events' in i.config ? i.config.events : []).map((e) => <Badge key={e}>{e}</Badge>)
                      )}
                    </div>
                  </Td>
                  <Td className="text-xs text-zinc-400">{i.last_ok_at ? <RelativeTime secs={i.last_ok_at} /> : 'never'}</Td>
                  <Td className="max-w-64 truncate text-xs text-red-400" title={i.last_error}>
                    {i.last_error || <span className="text-zinc-500">—</span>}
                  </Td>
                  <Td>
                    <div className="flex justify-end gap-1">
                      <IconButton
                        label={`Send test to ${i.name}`}
                        loading={test.isPending && test.variables === i.id}
                        onClick={() => test.mutate(i.id)}
                        icon={<Send className="h-3.5 w-3.5" />}
                      />
                      <IconButton label={`Edit ${i.name}`} onClick={() => setEditing(i)} icon={<Pencil className="h-3.5 w-3.5" />} />
                      <IconButton label={`Delete ${i.name}`} onClick={() => setDeleting(i)} icon={<Trash2 className="h-3.5 w-3.5 text-red-400" />} />
                    </div>
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </TableContainer>
      )}
      {editing && <IntegrationModal key={editing === 'new' ? 'new' : editing.id} editing={editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!deleting}
        title="Delete integration"
        body={
          <>
            Delete <strong>{deleting?.name}</strong>? Deliveries stop immediately.
          </>
        }
        confirmLabel="Delete"
        danger
        busy={del.isPending}
        onConfirm={() => deleting && del.mutate(deleting.id)}
        onCancel={() => setDeleting(null)}
      />
    </Card>
  )
}
