// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { Eye, EyeOff, KeyRound, Plug, PlugZap, Power, RefreshCw, Send, Timer } from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../api/client'
import { useRadio } from '../../api/hooks'
import { qk } from '../../api/queryKeys'
import type { RadioAdvanced, RadioAdvancedPatch, RadioConfigPatch, RadioResponse, RadioState, SelfInfo } from '../../api/types'
import { Gate } from '../../auth/Gate'
import { useAuth } from '../../auth/AuthContext'
import { missingPermissionText } from '../../auth/permissions'
import { Button } from '../../components/Button'
import { Card } from '../../components/Card'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { Console, type ConsoleLine } from '../../components/Console'
import { CopyButton, KeyPrefix } from '../../components/CopyText'
import { EmptyState } from '../../components/EmptyState'
import { ErrorBox } from '../../components/ErrorBox'
import { Checkbox, Field, Input, Select, Textarea } from '../../components/Field'
import { KeyValueList } from '../../components/KeyValue'
import { Modal } from '../../components/Modal'
import { PageHeader } from '../../components/PageHeader'
import { RelativeTime } from '../../components/RelativeTime'
import { LoadingBlock } from '../../components/Spinner'
import { useToast } from '../../components/Toast'
import { radioStateStyle } from '../../layout/Shell'
import { bandwidthKHz, battery, bytes, duration, freqMHz, num } from '../../lib/format'
import { cleanHex, isValidHex } from '../../lib/hexdump'
import { AUTOADD_BITS, advancedDiff, advancedErrors, advancedFormFrom, formatRanges, repeatFreqError, type AdvancedForm } from './radioAdvanced'
import { BANDWIDTHS_HZ, FREQ_KHZ_MAX, FREQ_KHZ_MIN, RADIO_PRESETS, presetLabel } from './radioPresets'

const TELEMETRY_MODES = [
  { v: 0, l: 'Deny' },
  { v: 1, l: 'Per-contact' },
  { v: 2, l: 'Allow all' },
]

interface ConfigForm {
  name: string
  lat: string
  lon: string
  tx_power: string
  freq_mhz: string
  bandwidth_hz: number
  sf: number
  cr: number
  client_repeat: boolean
  manual_add_contacts: boolean
  telemetry_base: number
  telemetry_loc: number
  telemetry_env: number
  advert_loc_share: boolean
  multi_acks: number
  path_hash_mode: number
}

function formFrom(st: RadioState): ConfigForm | null {
  const s = st.self
  if (!s) return null
  return {
    name: s.name,
    lat: String(s.lat),
    lon: String(s.lon),
    tx_power: String(s.tx_power),
    freq_mhz: (s.freq_khz / 1000).toFixed(3),
    bandwidth_hz: s.bandwidth_hz,
    sf: s.sf,
    cr: s.cr,
    client_repeat: !!st.device?.client_repeat,
    manual_add_contacts: s.manual_add_contacts,
    telemetry_base: s.telemetry_base,
    telemetry_loc: s.telemetry_loc,
    telemetry_env: s.telemetry_env,
    advert_loc_share: s.advert_loc_share,
    multi_acks: s.multi_acks,
    path_hash_mode: st.device?.path_hash_mode ?? 0,
  }
}

/** Only the fields that differ from the current radio state. */
export function configDiff(base: ConfigForm, f: ConfigForm): RadioConfigPatch {
  const p: RadioConfigPatch = {}
  if (f.name.trim() !== base.name) p.name = f.name.trim()
  if (Number(f.lat) !== Number(base.lat)) p.lat = Number(f.lat)
  if (Number(f.lon) !== Number(base.lon)) p.lon = Number(f.lon)
  if (Number(f.tx_power) !== Number(base.tx_power)) p.tx_power = Number(f.tx_power)
  const fk = Math.round(Number(f.freq_mhz) * 1000)
  if (fk !== Math.round(Number(base.freq_mhz) * 1000)) p.freq_khz = fk
  if (f.bandwidth_hz !== base.bandwidth_hz) p.bandwidth_hz = f.bandwidth_hz
  if (f.sf !== base.sf) p.sf = f.sf
  if (f.cr !== base.cr) p.cr = f.cr
  if (f.client_repeat !== base.client_repeat) p.client_repeat = f.client_repeat
  if (f.manual_add_contacts !== base.manual_add_contacts) p.manual_add_contacts = f.manual_add_contacts
  if (f.telemetry_base !== base.telemetry_base) p.telemetry_base = f.telemetry_base
  if (f.telemetry_loc !== base.telemetry_loc) p.telemetry_loc = f.telemetry_loc
  if (f.telemetry_env !== base.telemetry_env) p.telemetry_env = f.telemetry_env
  if (f.advert_loc_share !== base.advert_loc_share) p.advert_loc_share = f.advert_loc_share
  if (f.multi_acks !== base.multi_acks) p.multi_acks = f.multi_acks
  if (f.path_hash_mode !== base.path_hash_mode) p.path_hash_mode = f.path_hash_mode
  return p
}

const NAME_BAD = /[[\]\\:,?*]/

function ConfigCard({ state }: { state: RadioState }) {
  const { can } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const base = useMemo(() => formFrom(state), [state])
  // The ranges client repeat may use. A failed lookup leaves the check to the radio.
  const allowed = useQuery({ queryKey: qk.allowedRepeatFreq, queryFn: api.allowedRepeatFreq, enabled: state.state === 'connected', staleTime: 5 * 60_000, retry: false })
  const [f, setF] = useState<ConfigForm | null>(base)
  const [confirmRf, setConfirmRf] = useState(false)
  // Re-sync when the radio reports new values and the form is untouched.
  const [syncedFrom, setSyncedFrom] = useState(base)
  if (base !== syncedFrom) {
    setSyncedFrom(base)
    if (!f || !base || Object.keys(configDiff(syncedFrom ?? base, f)).length === 0) setF(base)
  }
  const m = useMutation({
    mutationFn: (p: RadioConfigPatch) => api.patchRadioConfig(p),
    onSuccess: (st) => {
      qc.setQueryData<RadioResponse>(qk.radio, (old) => (old ? { ...old, state: st } : { state: st, stats: {} }))
      toast.success('Radio configuration applied')
    },
  })
  if (!f || !base) return <Card title="Configuration"><EmptyState title="Radio not connected" hint="Configuration is read from the radio once it connects." /></Card>
  const set = (p: Partial<ConfigForm>) => setF((x) => (x ? { ...x, ...p } : x))
  const diff = configDiff(base, f)
  const dirty = Object.keys(diff).length > 0
  const rfChange = diff.freq_khz !== undefined || diff.bandwidth_hz !== undefined || diff.sf !== undefined || diff.cr !== undefined
  const maxTx = state.self?.max_tx_power ?? 22
  const nameErr = NAME_BAD.test(f.name) ? 'Must not contain [ ] \\ : , ? *' : !f.name.trim() ? 'Required' : undefined
  const latErr = f.lat !== '' && (Number.isNaN(Number(f.lat)) || Math.abs(Number(f.lat)) > 90) ? 'Latitude must be -90..90' : undefined
  const lonErr = f.lon !== '' && (Number.isNaN(Number(f.lon)) || Math.abs(Number(f.lon)) > 180) ? 'Longitude must be -180..180' : undefined
  const tx = Number(f.tx_power)
  const txErr = Number.isNaN(tx) || tx < -9 || tx > maxTx ? `-9..${maxTx} dBm` : undefined
  const fk = Number(f.freq_mhz) * 1000
  const freqErr = Number.isNaN(fk) || fk < FREQ_KHZ_MIN || fk > FREQ_KHZ_MAX ? `${FREQ_KHZ_MIN / 1000}-${FREQ_KHZ_MAX / 1000} MHz` : undefined
  const repeatErr = repeatFreqError(allowed.data?.ranges, f.freq_mhz, f.client_repeat)
  const invalid = !!(nameErr || latErr || lonErr || txErr || freqErr || repeatErr)
  const readOnly = !can('radio:config')
  const preset = RADIO_PRESETS.find((p) => Math.round(Number(f.freq_mhz) * 1000) === p.freq_khz && p.bandwidth_hz === f.bandwidth_hz && p.sf === f.sf && p.cr === f.cr)?.id ?? ''

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!dirty || invalid) return
    if (rfChange) setConfirmRf(true)
    else m.mutate(diff)
  }
  return (
    <Card title="Configuration" subtitle={readOnly ? missingPermissionText('radio:config') : 'Only changed fields are sent to the radio'}>
      <form onSubmit={submit}>
        <fieldset disabled={readOnly || m.isPending} className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Node name" error={nameErr} className="sm:col-span-3">
              {(id, d) => <Input id={id} aria-describedby={d} maxLength={31} value={f.name} onChange={(e) => set({ name: e.target.value })} />}
            </Field>
            <Field label="Latitude" error={latErr}>
              {(id, d) => <Input id={id} aria-describedby={d} inputMode="decimal" value={f.lat} onChange={(e) => set({ lat: e.target.value })} />}
            </Field>
            <Field label="Longitude" error={lonErr}>
              {(id, d) => <Input id={id} aria-describedby={d} inputMode="decimal" value={f.lon} onChange={(e) => set({ lon: e.target.value })} />}
            </Field>
            <Field label="TX power (dBm)" error={txErr} hint={`Max ${maxTx} dBm`}>
              {(id, d) => <Input id={id} aria-describedby={d} type="number" min={-9} max={maxTx} value={f.tx_power} onChange={(e) => set({ tx_power: e.target.value })} />}
            </Field>
          </div>

          <div className="space-y-3">
            <h3 className="text-xs font-semibold tracking-wide text-zinc-400 uppercase">LoRa parameters</h3>
            <Field label="Preset" hint="Every node on a mesh must use identical frequency, bandwidth, SF and CR. Check your local community's settings.">
              {(id, d) => (
                <Select
                  id={id}
                  aria-describedby={d}
                  value={preset}
                  onChange={(e) => {
                    const p = RADIO_PRESETS.find((x) => x.id === e.target.value)
                    if (p) set({ freq_mhz: (p.freq_khz / 1000).toFixed(3), bandwidth_hz: p.bandwidth_hz, sf: p.sf, cr: p.cr })
                  }}
                >
                  <option value="">Custom</option>
                  {RADIO_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {presetLabel(p)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <div className="grid gap-3 sm:grid-cols-4">
              <Field label="Frequency (MHz)" error={freqErr}>
                {(id, d) => <Input id={id} aria-describedby={d} inputMode="decimal" value={f.freq_mhz} onChange={(e) => set({ freq_mhz: e.target.value })} />}
              </Field>
              <Field label="Bandwidth">
                {(id) => (
                  <Select id={id} value={f.bandwidth_hz} onChange={(e) => set({ bandwidth_hz: Number(e.target.value) })}>
                    {(BANDWIDTHS_HZ.includes(f.bandwidth_hz) ? BANDWIDTHS_HZ : [...BANDWIDTHS_HZ, f.bandwidth_hz]).map((b) => (
                      <option key={b} value={b}>
                        {bandwidthKHz(b)}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="Spreading factor">
                {(id) => (
                  <Select id={id} value={f.sf} onChange={(e) => set({ sf: Number(e.target.value) })}>
                    {[5, 6, 7, 8, 9, 10, 11, 12].map((v) => (
                      <option key={v} value={v}>
                        SF{v}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="Coding rate">
                {(id) => (
                  <Select id={id} value={f.cr} onChange={(e) => set({ cr: Number(e.target.value) })}>
                    {[5, 6, 7, 8].map((v) => (
                      <option key={v} value={v}>
                        4/{v}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </div>
            <Checkbox
              label="Client repeat"
              hint={`Let this companion repeat packets (off-grid repeating). Increases airtime.${allowed.data?.ranges?.length ? ` Allowed on ${formatRanges(allowed.data.ranges)}.` : ''}`}
              checked={f.client_repeat}
              onChange={(v) => set({ client_repeat: v })}
            />
            {repeatErr && <p role="alert" className="text-xs text-red-400">{repeatErr}</p>}
          </div>

          <div className="space-y-3">
            <h3 className="text-xs font-semibold tracking-wide text-zinc-400 uppercase">Behaviour</h3>
            <div className="grid gap-3 sm:grid-cols-3">
              {(['telemetry_base', 'telemetry_loc', 'telemetry_env'] as const).map((k) => (
                <Field key={k} label={k === 'telemetry_base' ? 'Telemetry: base' : k === 'telemetry_loc' ? 'Telemetry: location' : 'Telemetry: environment'}>
                  {(id) => (
                    <Select id={id} value={f[k]} onChange={(e) => set({ [k]: Number(e.target.value) })}>
                      {TELEMETRY_MODES.map((t) => (
                        <option key={t.v} value={t.v}>
                          {t.l}
                        </option>
                      ))}
                    </Select>
                  )}
                </Field>
              ))}
              <Field label="Multi-acks" hint="Extra ACK copies sent for received DMs (0 = off).">
                {(id, d) => (
                  <Select id={id} aria-describedby={d} value={f.multi_acks} onChange={(e) => set({ multi_acks: Number(e.target.value) })}>
                    {[0, 1, 2, 3].map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
              <Field label="Path hash mode" hint="Bytes per hop in paths this node originates. Needs firmware protocol v10+.">
                {(id, d) => (
                  <Select id={id} aria-describedby={d} value={f.path_hash_mode} onChange={(e) => set({ path_hash_mode: Number(e.target.value) })}>
                    {[0, 1, 2].map((v) => (
                      <option key={v} value={v}>
                        Mode {v} ({v + 1}-byte hashes)
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            </div>
            <Checkbox label="Share location in adverts" checked={f.advert_loc_share} onChange={(v) => set({ advert_loc_share: v })} />
            <Checkbox label="Manually add contacts" hint="When on, heard adverts are not added to the radio's contact table automatically." checked={f.manual_add_contacts} onChange={(v) => set({ manual_add_contacts: v })} />
          </div>
        </fieldset>
        <ErrorBox error={m.error} title="Configuration not applied" className="mt-4" />
        {!readOnly && (
          <div className="mt-4 flex items-center gap-2 border-t border-zinc-800 pt-3">
            <Button type="submit" variant="primary" disabled={!dirty || invalid} loading={m.isPending}>
              Apply {dirty ? `(${Object.keys(diff).length})` : ''}
            </Button>
            <Button onClick={() => setF(base)} disabled={!dirty || m.isPending}>
              Reset
            </Button>
            {dirty && <span className="truncate font-mono text-xs text-zinc-500">{Object.keys(diff).join(', ')}</span>}
          </div>
        )}
      </form>
      <ConfirmDialog
        open={confirmRf}
        title="Change LoRa parameters?"
        body="Changing frequency, bandwidth, spreading factor or coding rate takes this radio off any mesh that does not use the new settings. If HopLight reaches the radio over the mesh itself, you may lose it."
        confirmLabel="Apply"
        danger
        onConfirm={() => {
          setConfirmRf(false)
          m.mutate(diff)
        }}
        onCancel={() => setConfirmRf(false)}
      />
    </Card>
  )
}

function DeviceCard({ data }: { data: RadioResponse }) {
  const st = data.state
  const d = st.device
  const s: SelfInfo | undefined = st.self
  const style = radioStateStyle(st.state)
  return (
    <Card title="Device">
      <KeyValueList
        items={[
          { k: 'State', v: <span className={style.text}>{style.label}</span> },
          { k: 'Since', v: <RelativeTime ms={Date.parse(st.since)} /> },
          { k: 'Error', v: <span className="text-red-400">{st.error}</span>, hidden: !st.error },
          { k: 'Endpoint', v: <span className="font-mono text-xs">{st.endpoint}</span> },
          { k: 'Model', v: d?.model ?? '—' },
          { k: 'Firmware', v: d ? `${d.firmware_version} (code ${d.firmware_ver_code})` : '—' },
          { k: 'Build date', v: d?.build_date ?? '—' },
          { k: 'Capacity', v: d ? `${d.max_contacts} contacts · ${d.max_channels} channels` : '—' },
          { k: 'Name', v: s?.name ?? '—' },
          { k: 'Public key', v: s ? <KeyPrefix value={s.public_key} chars={16} /> : '—' },
          { k: 'LoRa settings', v: s ? <span className="font-mono text-xs">{freqMHz(s.freq_khz)} · {bandwidthKHz(s.bandwidth_hz)} · SF{s.sf} · CR4/{s.cr}</span> : '—' },
          { k: 'TX power', v: s ? `${s.tx_power} / ${s.max_tx_power} dBm` : '—' },
          { k: 'Location', v: s ? `${s.lat.toFixed(5)}, ${s.lon.toFixed(5)}` : '—' },
          { k: 'Battery', v: battery(data.stats.core?.battery_mv ?? st.battery?.battery_mv) },
          { k: 'Storage', v: st.battery ? `${bytes(st.battery.storage_used_kb * 1024)} / ${bytes(st.battery.storage_total_kb * 1024)}` : '—' },
          { k: 'Reconnects', v: st.reconnects },
          { k: 'Last RX', v: st.last_rx_at ? <RelativeTime ms={Date.parse(st.last_rx_at)} /> : '—' },
        ]}
      />
    </Card>
  )
}

function StatsCard({ data }: { data: RadioResponse }) {
  const { core, radio, packets } = data.stats
  if (!core && !radio && !packets) return null
  return (
    <Card title="Live statistics" subtitle="From the radio's periodic stats sample">
      <KeyValueList
        cols={2}
        items={[
          { k: 'Uptime', v: duration(core?.uptime_secs) },
          { k: 'TX queue', v: num(core?.queue_len) },
          { k: 'Error flags', v: core ? `0x${core.err_flags.toString(16)}` : '—' },
          { k: 'Noise floor', v: radio ? `${radio.noise_floor} dBm` : '—' },
          { k: 'Last RSSI / SNR', v: radio ? `${radio.last_rssi} dBm / ${radio.last_snr} dB` : '—' },
          { k: 'Airtime TX / RX', v: radio ? `${duration(radio.tx_air_secs)} / ${duration(radio.rx_air_secs)}` : '—' },
          { k: 'Packets RX / TX', v: packets ? `${num(packets.recv)} / ${num(packets.sent)}` : '—' },
          { k: 'Flood RX / TX', v: packets ? `${num(packets.recv_flood)} / ${num(packets.sent_flood)}` : '—' },
          { k: 'Direct RX / TX', v: packets ? `${num(packets.recv_direct)} / ${num(packets.sent_direct)}` : '—' },
          { k: 'RX errors', v: num(packets?.recv_errors) },
        ]}
      />
    </Card>
  )
}

function ActionsCard({ connected }: { connected: boolean }) {
  const toast = useToast()
  const [confirm, setConfirm] = useState<'reboot' | 'disconnect' | null>(null)
  const run = useMutation({
    mutationFn: async (a: 'advert0' | 'advertFlood' | 'clock' | 'reconnect' | 'disconnect' | 'reboot') => {
      switch (a) {
        case 'advert0':
          return api.sendAdvert(false)
        case 'advertFlood':
          return api.sendAdvert(true)
        case 'clock':
          return api.clockSync()
        case 'reconnect':
          return api.reconnect()
        case 'disconnect':
          return api.disconnect()
        case 'reboot':
          return api.reboot()
      }
    },
    onSuccess: (_, a) =>
      toast.success(
        {
          advert0: 'Zero-hop advert sent',
          advertFlood: 'Flood advert sent',
          clock: 'Radio clock synchronised',
          reconnect: 'Reconnecting',
          disconnect: 'Disconnected; TCP slot released',
          reboot: 'Reboot requested',
        }[a],
      ),
    onError: (e) => toast.error('Action failed', e),
  })
  const busy = (a: string) => run.isPending && run.variables === a
  return (
    <Card title="Actions">
      <div className="space-y-4 text-sm">
        <div>
          <p className="mb-1.5 text-xs text-zinc-400">Announce this node. Zero-hop reaches direct neighbours only; flood is relayed by every repeater (use sparingly).</p>
          <div className="flex flex-wrap gap-2">
            <Gate perm="network:diagnose" mode="disable">
              <Button icon={<Send className="h-3.5 w-3.5" />} disabled={!connected} loading={busy('advert0')} onClick={() => run.mutate('advert0')}>
                Advert (zero-hop)
              </Button>
            </Gate>
            <Gate perm="network:diagnose" mode="disable">
              <Button icon={<Send className="h-3.5 w-3.5" />} disabled={!connected} loading={busy('advertFlood')} onClick={() => run.mutate('advertFlood')}>
                Advert (flood)
              </Button>
            </Gate>
            <Gate perm="radio:config" mode="disable">
              <Button icon={<Timer className="h-3.5 w-3.5" />} disabled={!connected} loading={busy('clock')} onClick={() => run.mutate('clock')}>
                Sync clock
              </Button>
            </Gate>
          </div>
        </div>
        <div>
          <p className="mb-1.5 text-xs text-zinc-400">
            Connection. A TCP companion radio accepts a single client: <strong className="text-zinc-300">Disconnect</strong> releases that slot so another app can connect, and HopLight stays
            offline until you reconnect.
          </p>
          <div className="flex flex-wrap gap-2">
            <Gate perm="radio:config" mode="disable">
              <Button icon={<PlugZap className="h-3.5 w-3.5" />} loading={busy('reconnect')} onClick={() => run.mutate('reconnect')}>
                Reconnect
              </Button>
            </Gate>
            <Gate perm="radio:config" mode="disable">
              <Button icon={<Plug className="h-3.5 w-3.5" />} loading={busy('disconnect')} onClick={() => setConfirm('disconnect')}>
                Disconnect
              </Button>
            </Gate>
            <Gate perm="radio:config" mode="disable">
              <Button variant="danger" icon={<Power className="h-3.5 w-3.5" />} disabled={!connected} loading={busy('reboot')} onClick={() => setConfirm('reboot')}>
                Reboot radio
              </Button>
            </Gate>
          </div>
        </div>
      </div>
      <ConfirmDialog
        open={confirm === 'reboot'}
        title="Reboot the radio?"
        body="The radio restarts and the session drops; HopLight reconnects automatically once it is back. Messages sent meanwhile are lost."
        confirmLabel="Reboot"
        danger
        onConfirm={() => {
          setConfirm(null)
          run.mutate('reboot')
        }}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog
        open={confirm === 'disconnect'}
        title="Disconnect from the radio?"
        body="HopLight stops receiving packets and messages until you press Reconnect. Use this to let another client (for example the MeshCore app over TCP) take the radio's single connection slot."
        confirmLabel="Disconnect"
        onConfirm={() => {
          setConfirm(null)
          run.mutate('disconnect')
        }}
        onCancel={() => setConfirm(null)}
      />
    </Card>
  )
}

function AdvancedSettings({ advanced }: { advanced: RadioAdvanced | undefined }) {
  const { can } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const base = useMemo(() => advancedFormFrom(advanced), [advanced])
  const [f, setF] = useState<AdvancedForm | null>(base)
  const [syncedFrom, setSyncedFrom] = useState(base)
  if (base !== syncedFrom) {
    setSyncedFrom(base)
    if (!f || !base || Object.keys(advancedDiff(syncedFrom ?? base, f)).length === 0) setF(base)
  }
  const m = useMutation({
    mutationFn: (p: RadioAdvancedPatch) => api.patchRadioAdvanced(p),
    onSuccess: (a) => {
      qc.setQueryData<RadioAdvanced>(qk.radioAdvanced, a)
      toast.success('Advanced settings applied')
    },
  })
  if (!f || !base || !can('radio:config')) return null
  const set = (p: Partial<AdvancedForm>) => setF((x) => (x ? { ...x, ...p } : x))
  const errs = advancedErrors(f)
  const diff = advancedDiff(base, f)
  const dirty = Object.keys(diff).length > 0
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault()
        if (dirty && Object.keys(errs).length === 0) m.mutate(diff)
      }}
    >
      <h3 className="text-xs font-semibold tracking-wide text-zinc-400 uppercase">Change settings</h3>
      <fieldset disabled={m.isPending} className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="RX delay base" error={errs.rx_delay_base} hint="Base of the random delay before relaying a flood packet.">
            {(id, d) => <Input id={id} aria-describedby={d} inputMode="decimal" value={f.rx_delay_base} onChange={(e) => set({ rx_delay_base: e.target.value })} />}
          </Field>
          <Field label="Airtime factor" error={errs.airtime_factor} hint="Share of airtime kept idle after each transmission.">
            {(id, d) => <Input id={id} aria-describedby={d} inputMode="decimal" value={f.airtime_factor} onChange={(e) => set({ airtime_factor: e.target.value })} />}
          </Field>
          <Field label="Default flood scope" error={errs.default_flood_scope} hint="Region name for flood packets that name no scope; empty for none.">
            {(id, d) => <Input id={id} aria-describedby={d} maxLength={30} value={f.default_flood_scope} onChange={(e) => set({ default_flood_scope: e.target.value })} />}
          </Field>
          <Field label="Auto-add max hops" error={errs.autoadd_max_hops} hint="0 = no limit, 1 = direct adverts only, N = up to N-1 hops.">
            {(id, d) => <Input id={id} aria-describedby={d} inputMode="numeric" value={f.autoadd_max_hops} onChange={(e) => set({ autoadd_max_hops: e.target.value })} />}
          </Field>
        </div>
        <div className="space-y-1">
          <p className="text-sm text-zinc-300">Auto-add contacts of these kinds</p>
          {AUTOADD_BITS.map(({ bit, label }) => (
            <Checkbox key={bit} label={label} checked={(f.autoadd_config & bit) !== 0} onChange={(v) => set({ autoadd_config: v ? f.autoadd_config | bit : f.autoadd_config & ~bit })} />
          ))}
          <p className="text-xs text-zinc-500">Only used while “Manually add contacts” is on.</p>
        </div>
      </fieldset>
      <ErrorBox error={m.error} title="Settings not applied" />
      <div className="flex items-center gap-2">
        <Button type="submit" variant="primary" disabled={!dirty || Object.keys(errs).length > 0} loading={m.isPending}>
          Apply {dirty ? `(${Object.keys(diff).length})` : ''}
        </Button>
        <Button onClick={() => setF(base)} disabled={!dirty || m.isPending}>
          Reset
        </Button>
      </div>
    </form>
  )
}

function AdvancedCard({ connected }: { connected: boolean }) {
  const q = useQuery({ queryKey: qk.radioAdvanced, queryFn: api.radioAdvanced, enabled: connected, staleTime: 60_000 })
  const tel = useQuery({ queryKey: qk.selfTelemetry, queryFn: api.selfTelemetry, enabled: connected, staleTime: 60_000 })
  const exp = useQuery({ queryKey: ['radio', 'export'], queryFn: api.selfExport, enabled: connected, staleTime: 5 * 60_000 })
  if (!connected) return null
  const a = q.data
  const vars = a?.custom_vars && typeof a.custom_vars === 'object' ? Object.entries(a.custom_vars as Record<string, unknown>) : []
  return (
    <Card title="Advanced" actions={<Button size="sm" variant="ghost" icon={<RefreshCw className="h-3.5 w-3.5" />} onClick={() => { void q.refetch(); void tel.refetch() }} aria-label="Refresh advanced info" />}>
      {q.isLoading ? (
        <LoadingBlock />
      ) : q.error ? (
        <ErrorBox error={q.error} />
      ) : (
        <div className="space-y-4">
          <KeyValueList
            items={[
              { k: 'RX delay base', v: a?.tuning ? a.tuning.rx_delay_base : '—' },
              { k: 'Airtime factor', v: a?.tuning ? a.tuning.airtime_factor : '—' },
              { k: 'Auto-add config', v: a?.autoadd ? `0x${a.autoadd.config.toString(16)} · max hops ${a.autoadd.max_hops}` : '—' },
              { k: 'Default flood scope', v: a?.default_flood_scope || '—' },
              ...vars.map(([k, v]) => ({ k: <span className="font-mono text-xs">{k}</span>, v: String(v) })),
            ]}
          />
          <AdvancedSettings advanced={a} />
          <div>
            <h3 className="mb-1 text-xs font-semibold tracking-wide text-zinc-400 uppercase">Self telemetry</h3>
            {tel.error ? (
              <ErrorBox error={tel.error} />
            ) : (tel.data ?? []).length === 0 ? (
              <p className="text-xs text-zinc-500">No sensor values.</p>
            ) : (
              <KeyValueList items={(tel.data ?? []).map((v) => ({ k: `${v.name} (ch ${v.channel})`, v: `${typeof v.value === 'object' ? JSON.stringify(v.value) : String(v.value)}${v.unit ? ` ${v.unit}` : ''}` }))} />
            )}
          </div>
          {exp.data && (
            <div>
              <h3 className="mb-1 text-xs font-semibold tracking-wide text-zinc-400 uppercase">Share this node</h3>
              <div className="flex items-center gap-2">
                <code className="min-w-0 flex-1 truncate rounded border border-zinc-800 bg-zinc-950 px-2 py-1 font-mono text-[11px] text-zinc-300" title={exp.data.uri}>
                  {exp.data.uri}
                </code>
                <CopyButton value={exp.data.uri} label="Copy URI" />
              </div>
            </div>
          )}
        </div>
      )}
    </Card>
  )
}

function CompanionCli({ connected }: { connected: boolean }) {
  const { can } = useAuth()
  const [lines, setLines] = useState<ConsoleLine[]>([])
  const [seq, setSeq] = useState(0)
  const m = useMutation({ mutationFn: (cmd: string) => api.companionCli(cmd) })
  const push = (l: Omit<ConsoleLine, 'id'>, n: number) => setLines((xs) => [...xs.slice(-300), { ...l, id: n }])
  const submit = (cmd: string) => {
    const n = seq + 2
    setSeq(n)
    push({ ts: Date.now(), kind: 'cmd', text: cmd }, n - 1)
    m.mutate(cmd, {
      onSuccess: (r) => push({ ts: Date.now(), kind: 'reply', text: r.reply || '(empty reply)' }, n),
      onError: (e) => push({ ts: Date.now(), kind: 'error', text: e instanceof Error ? e.message : String(e) }, n),
    })
  }
  return (
    <Card title="Companion CLI" subtitle="Commands run on the companion radio itself; every command is audited">
      <Console
        label="Companion CLI"
        lines={lines}
        onSubmit={submit}
        busy={m.isPending}
        disabled={!can('radio:config') || !connected}
        disabledReason={!can('radio:config') ? missingPermissionText('radio:config') : 'Radio not connected'}
      />
    </Card>
  )
}

function PrivateKeyCard({ connected }: { connected: boolean }) {
  const toast = useToast()
  const qc = useQueryClient()
  const [confirmExport, setConfirmExport] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  // The key lives only in component state: never in the query cache, never persisted.
  const [key, setKey] = useState<string | null>(null)
  const [shown, setShown] = useState(false)
  const [importHex, setImportHex] = useState('')
  const [confirmImport, setConfirmImport] = useState(false)
  useEffect(() => {
    if (!key) return
    const t = setTimeout(() => {
      setKey(null)
      setShown(false)
    }, 120_000)
    return () => clearTimeout(t)
  }, [key])
  const exp = useMutation({
    mutationFn: api.exportPrivateKey,
    onSuccess: (r) => setKey(r.private_key),
    onError: (e) => toast.error('Export failed', e),
  })
  const imp = useMutation({
    mutationFn: (hex: string) => api.importPrivateKey(hex),
    onSuccess: (st) => {
      setImportHex('')
      setImportOpen(false)
      qc.setQueryData<RadioResponse>(qk.radio, (old) => (old ? { ...old, state: st } : { state: st, stats: {} }))
      toast.success('Private key imported', 'The radio now has a new identity.')
    },
  })
  const hex = cleanHex(importHex)
  const importValid = isValidHex(importHex) && (hex.length === 64 || hex.length === 128)
  return (
    <Card title="Identity key" subtitle="The radio's private key is its identity on the mesh">
      <p className="mb-3 text-xs text-zinc-400">
        Anyone with the private key can impersonate this node and read its direct messages. Exports and imports are audited. The key is never stored by the browser and is cleared
        from the page after two minutes.
      </p>
      <div className="flex flex-wrap gap-2">
        <Gate perm="radio:secrets" mode="disable">
          <Button icon={<KeyRound className="h-3.5 w-3.5" />} disabled={!connected} loading={exp.isPending} onClick={() => setConfirmExport(true)}>
            Export private key
          </Button>
        </Gate>
        <Gate perm="radio:secrets" mode="disable">
          <Button variant="danger" icon={<KeyRound className="h-3.5 w-3.5" />} disabled={!connected} onClick={() => setImportOpen(true)}>
            Import private key
          </Button>
        </Gate>
      </div>
      {key && (
        <div className="mt-3 space-y-2 rounded-md border border-amber-900/60 bg-amber-950/20 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-amber-300">Private key</span>
            <div className="flex gap-1">
              <Button size="xs" variant="ghost" icon={shown ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />} onClick={() => setShown((s) => !s)}>
                {shown ? 'Hide' : 'Reveal'}
              </Button>
              <CopyButton value={key} />
              <Button
                size="xs"
                variant="ghost"
                onClick={() => {
                  setKey(null)
                  setShown(false)
                }}
              >
                Clear
              </Button>
            </div>
          </div>
          <code className="block font-mono text-[11px] break-all text-zinc-200">{shown ? key : '•'.repeat(Math.min(64, key.length))}</code>
        </div>
      )}
      <ConfirmDialog
        open={confirmExport}
        title="Export the private key?"
        body="The key will be shown on this screen. Make sure nobody is looking and store it somewhere safe; this export is recorded in the audit log."
        typeToConfirm="export"
        confirmLabel="Export"
        danger
        onConfirm={() => {
          setConfirmExport(false)
          exp.mutate()
        }}
        onCancel={() => setConfirmExport(false)}
      />
      <Modal
        open={importOpen}
        onClose={() => {
          setImportOpen(false)
          setImportHex('')
        }}
        title="Import private key"
        footer={
          <>
            <Button
              onClick={() => {
                setImportOpen(false)
                setImportHex('')
              }}
            >
              Cancel
            </Button>
            <Button variant="danger" disabled={!importValid} loading={imp.isPending} onClick={() => setConfirmImport(true)}>
              Import
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm">
          <p className="text-amber-400">This replaces the radio's identity. Contacts will see a different node; the current key is lost unless you exported it.</p>
          <Field label="Private key (hex)" error={importHex && !importValid ? 'Expected 64 bytes (128 hex characters) or a 32-byte seed' : undefined}>
            {(id, d) => <Textarea id={id} aria-describedby={d} rows={3} className="font-mono text-xs" autoComplete="off" spellCheck={false} value={importHex} onChange={(e) => setImportHex(e.target.value)} />}
          </Field>
          <ErrorBox error={imp.error} title="Import failed" />
        </div>
      </Modal>
      <ConfirmDialog
        open={confirmImport}
        title="Replace the radio identity?"
        body="This cannot be undone from HopLight."
        typeToConfirm="replace identity"
        confirmLabel="Replace"
        danger
        onConfirm={() => {
          setConfirmImport(false)
          imp.mutate(hex)
        }}
        onCancel={() => setConfirmImport(false)}
      />
    </Card>
  )
}

export default function RadioPage() {
  const { data, isLoading, error } = useRadio()
  if (isLoading) return <LoadingBlock label="Loading radio" />
  if (error || !data) return <ErrorBox error={error} title="Radio status unavailable" />
  const connected = data.state.state === 'connected'
  return (
    <div className="space-y-4">
      <PageHeader title="My radio" subtitle="The companion radio HopLight is connected to: device, configuration and maintenance. Repeaters are managed under Repeaters." />
      <div className="grid gap-4 xl:grid-cols-3">
        <div className="space-y-4">
          <DeviceCard data={data} />
          <StatsCard data={data} />
        </div>
        <div className="space-y-4 xl:col-span-2">
          <ConfigCard state={data.state} />
          <ActionsCard connected={connected} />
        </div>
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <CompanionCli connected={connected} />
        <div className="space-y-4">
          <PrivateKeyCard connected={connected} />
          <AdvancedCard connected={connected} />
        </div>
      </div>
    </div>
  )
}
