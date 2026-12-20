// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query'
import { RefreshCw } from 'lucide-react'
import { api } from '../../../api/client'
import { qk } from '../../../api/queryKeys'
import type { Contact, RepeaterStatus } from '../../../api/types'
import { Gate } from '../../../auth/Gate'
import { Button } from '../../../components/Button'
import { Card } from '../../../components/Card'
import { ErrorBox } from '../../../components/ErrorBox'
import { KeyValueList, type KV } from '../../../components/KeyValue'
import { RelativeTime } from '../../../components/RelativeTime'
import { RssiPill, SnrPill } from '../../../components/SignalPill'
import { battery, duration, num } from '../../../lib/format'
import { RequestPhase, useRequest } from '../workbench/manage/useRequest'

function statusItems(s: RepeaterStatus): KV[] {
  const opt = (v: number | undefined) => (v === undefined ? undefined : num(v))
  return [
    { k: 'Battery', v: battery(s.battery_mv) },
    { k: 'Uptime', v: duration(s.uptime_secs) },
    { k: 'Noise floor at repeater', v: `${s.noise_floor} dBm` },
    { k: 'RSSI of last packet it heard', v: <RssiPill rssi={s.last_rssi} /> },
    { k: 'SNR of last packet it heard', v: <SnrPill snr={s.last_snr} /> },
    { k: 'TX queue', v: s.tx_queue_len },
    { k: 'Packets received', v: num(s.packets_recv) },
    { k: 'Packets sent', v: num(s.packets_sent) },
    { k: 'Received flood / direct', v: `${num(s.recv_flood)} / ${num(s.recv_direct)}` },
    { k: 'Sent flood / direct', v: `${num(s.sent_flood)} / ${num(s.sent_direct)}` },
    { k: 'Duplicates flood / direct', v: `${num(s.flood_dups)} / ${num(s.direct_dups)}` },
    { k: 'TX airtime', v: `${duration(s.tx_air_secs)}${s.uptime_secs ? ` (${((100 * s.tx_air_secs) / s.uptime_secs).toFixed(2)}%)` : ''}` },
    { k: 'RX airtime', v: s.rx_air_secs !== undefined ? duration(s.rx_air_secs) : '—', hidden: s.rx_air_secs === undefined },
    { k: 'Receive errors', v: opt(s.recv_errors), hidden: s.recv_errors === undefined },
    { k: 'Error events', v: num(s.err_events) },
    { k: 'Room posts', v: opt(s.posted), hidden: s.posted === undefined },
    { k: 'Room post pushes', v: opt(s.post_push), hidden: s.post_push === undefined },
  ]
}

export function StatusCard({ contact }: { contact: Contact }) {
  const key = contact.public_key
  const qc = useQueryClient()
  const latest = useQuery<RepeaterStatus>({ queryKey: qk.repeaterStatus(key), queryFn: skipToken, staleTime: Infinity })
  const history = useQuery({ queryKey: qk.contactHistory(key, 'status'), queryFn: () => api.contactHistory<RepeaterStatus>(key, 'status', '168h', 1) })
  const fetchStatus = useRequest(contact, 'status request', () => api.repeaterStatus(key), {
    onSuccess: (s) => {
      qc.setQueryData(qk.repeaterStatus(key), s)
      void qc.invalidateQueries({ queryKey: qk.contactHistory(key, 'status') })
    },
  })
  const points = history.data ?? []
  const shown = latest.data ?? points[0]?.data
  const shownAt = latest.dataUpdatedAt || points[0]?.ts
  return (
    <Card
      title="Status reported by the repeater"
      subtitle={shown && shownAt ? <>Its own figures, as of <RelativeTime ms={shownAt} /></> : 'Its own battery, noise and counters, requested over the mesh'}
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
        {shown ? <KeyValueList items={statusItems(shown)} cols={2} /> : <p className="text-sm text-zinc-400">No status recorded for this node yet.</p>}
        <ErrorBox error={history.error} title="Could not load history" />
      </div>
    </Card>
  )
}
