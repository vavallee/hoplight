// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useQueryClient } from '@tanstack/react-query'
import { RefreshCw } from 'lucide-react'
import type { ReactNode } from 'react'
import { api } from '../../../../api/client'
import { qk } from '../../../../api/queryKeys'
import type { Contact, RepeaterStatus } from '../../../../api/types'
import { Gate } from '../../../../auth/Gate'
import { Button } from '../../../../components/Button'
import { Card } from '../../../../components/Card'
import { ErrorBox } from '../../../../components/ErrorBox'
import { RelativeTime } from '../../../../components/RelativeTime'
import { battery, duration, num } from '../../../../lib/format'
import { RequestPhase, useRequest } from './useRequest'
import { useLatestStatus } from '../useLatestStatus'

export interface StatusRow {
  k: string
  v: ReactNode
  /** Plain text for tests and screen readers. */
  text: string
}
export interface StatusGroup {
  id: 'radio' | 'traffic' | 'power' | 'room'
  title: string
  rows: StatusRow[]
}

const row = (k: string, text: string): StatusRow => ({ k, v: text, text })

/** The status reply grouped by what the figures mean, never the 17 flat rows. A figure the repeater did not report is left out. */
export function groupStatus(s: RepeaterStatus): StatusGroup[] {
  const pct = (part: number, whole: number) => (whole > 0 ? ` (${((100 * part) / whole).toFixed(2)}% of uptime)` : '')
  const radio: StatusRow[] = [
    row('Noise floor at repeater', `${s.noise_floor} dBm`),
    row('RSSI of last packet', `${s.last_rssi} dBm`),
    row('SNR of last packet', `${s.last_snr} dB`),
    row('TX airtime', `${duration(s.tx_air_secs)}${pct(s.tx_air_secs, s.uptime_secs)}`),
  ]
  if (s.rx_air_secs !== undefined) radio.push(row('RX airtime', `${duration(s.rx_air_secs)}${pct(s.rx_air_secs, s.uptime_secs)}`))
  if (s.recv_errors !== undefined) radio.push(row('Receive errors', num(s.recv_errors)))
  radio.push(row('Error events', num(s.err_events)))
  const traffic: StatusRow[] = [
    row('Packets received', num(s.packets_recv)),
    row('Packets sent', num(s.packets_sent)),
    row('Received flood / direct', `${num(s.recv_flood)} / ${num(s.recv_direct)}`),
    row('Sent flood / direct', `${num(s.sent_flood)} / ${num(s.sent_direct)}`),
    row('Duplicates flood / direct', `${num(s.flood_dups)} / ${num(s.direct_dups)}`),
    row('TX queue', num(s.tx_queue_len)),
  ]
  const power: StatusRow[] = [row('Battery', battery(s.battery_mv)), row('Uptime', duration(s.uptime_secs))]
  const out: StatusGroup[] = [
    { id: 'radio', title: 'Radio', rows: radio },
    { id: 'traffic', title: 'Traffic', rows: traffic },
    { id: 'power', title: 'Power and uptime', rows: power },
  ]
  if (s.posted !== undefined || s.post_push !== undefined) out.push({ id: 'room', title: 'Room', rows: [row('Posts', num(s.posted ?? 0)), row('Post pushes', num(s.post_push ?? 0))] })
  return out
}

/** The four figures that answer "is it healthy": battery, uptime, noise floor, transmit airtime share. */
export function headline(s: RepeaterStatus): { k: string; v: string }[] {
  return [
    { k: 'Battery', v: battery(s.battery_mv) },
    { k: 'Uptime', v: duration(s.uptime_secs) },
    { k: 'Noise floor', v: `${s.noise_floor} dBm` },
    { k: 'TX airtime', v: s.uptime_secs > 0 ? `${((100 * s.tx_air_secs) / s.uptime_secs).toFixed(2)}%` : duration(s.tx_air_secs) },
  ]
}

export function StatusPanel({ contact }: { contact: Contact }) {
  const key = contact.public_key
  const qc = useQueryClient()
  const { status, at } = useLatestStatus(key)
  const fetchStatus = useRequest(contact, 'status request', () => api.repeaterStatus(key), {
    onSuccess: (s) => {
      qc.setQueryData(qk.repeaterStatus(key), s)
      void qc.invalidateQueries({ queryKey: qk.contactHistory(key, 'status') })
    },
  })
  return (
    <Card
      title="Status"
      subtitle={status && at ? <>Reported by the repeater <RelativeTime ms={at} /></> : 'Its own battery, noise and counters, requested over the mesh'}
      actions={
        <Gate perm="network:diagnose" mode="disable">
          <Button size="sm" variant="primary" icon={<RefreshCw className="h-3.5 w-3.5" />} loading={fetchStatus.isPending} onClick={() => fetchStatus.mutate()}>
            Request status
          </Button>
        </Gate>
      }
    >
      <div className="space-y-4">
        <RequestPhase text={fetchStatus.phase} />
        <ErrorBox error={fetchStatus.error} title="Status request failed" />
        {status ? (
          <>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {headline(status).map((h) => (
                <div key={h.k} className="min-w-0">
                  <dt className="text-[11px] font-medium tracking-wide text-zinc-400 uppercase">{h.k}</dt>
                  <dd className="text-lg font-semibold text-zinc-100 tabular-nums">{h.v}</dd>
                </div>
              ))}
            </dl>
            <div className="grid gap-4 md:grid-cols-2">
              {groupStatus(status).map((g) => (
                <section key={g.id} aria-label={g.title} data-group={g.id}>
                  <h3 className="mb-1 text-xs font-semibold tracking-wide text-zinc-400 uppercase">{g.title}</h3>
                  <dl className="text-sm">
                    {g.rows.map((r) => (
                      <div key={r.k} className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-zinc-800/60 py-1 last:border-0">
                        <dt className="text-zinc-300">{r.k}</dt>
                        <dd className="text-right text-zinc-100 tabular-nums">{r.v}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              ))}
            </div>
          </>
        ) : (
          <p className="text-sm text-zinc-300">No status recorded for this node yet. Request status to read it.</p>
        )}
      </div>
    </Card>
  )
}
