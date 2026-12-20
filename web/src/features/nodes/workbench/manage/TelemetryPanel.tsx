// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Thermometer } from 'lucide-react'
import { api } from '../../../../api/client'
import { qk } from '../../../../api/queryKeys'
import type { Contact, LPPValue } from '../../../../api/types'
import { Gate } from '../../../../auth/Gate'
import { Button } from '../../../../components/Button'
import { Card } from '../../../../components/Card'
import { ErrorBox } from '../../../../components/ErrorBox'
import { RelativeTime } from '../../../../components/RelativeTime'
import { lppInUnits } from '../../../../lib/format'
import { useUnits } from '../../../../lib/units'
import { lppValueText } from '../../nodeUtils'
import { requestKey } from '../useInFlight'

/** Latest telemetry: the one requested in this visit if it is newer, else the newest stored one. */
export function TelemetryPanel({ contact }: { contact: Contact }) {
  const key = contact.public_key
  const qc = useQueryClient()
  const [units] = useUnits()
  const live = useQuery<LPPValue[]>({ queryKey: qk.repeaterTelemetry(key), queryFn: skipToken, staleTime: Infinity })
  const stored = useQuery({ queryKey: qk.contactHistory(key, 'lpp'), queryFn: () => api.contactHistory<LPPValue[]>(key, 'lpp', '168h', 1) })
  const req = useMutation({
    mutationKey: requestKey(key, 'telemetry'),
    mutationFn: () => api.repeaterTelemetry(key),
    onSuccess: (v) => {
      qc.setQueryData(qk.repeaterTelemetry(key), v)
      void qc.invalidateQueries({ queryKey: qk.contactHistory(key, 'lpp') })
    },
  })
  const newest = stored.data?.[0]
  const useLive = !!live.data && (!newest || live.dataUpdatedAt >= newest.ts)
  const values = useLive ? live.data : newest?.data
  const at = useLive ? live.dataUpdatedAt : newest?.ts
  return (
    <Card
      title="Telemetry"
      subtitle={values && at ? <>{useLive ? 'Requested' : 'Stored'} <RelativeTime ms={at} /></> : 'Sensor values reported by the node (Cayenne LPP)'}
      actions={
        <Gate perm="network:diagnose" mode="disable">
          <Button size="sm" icon={<Thermometer className="h-3.5 w-3.5" />} loading={req.isPending} onClick={() => req.mutate()}>
            Request telemetry
          </Button>
        </Gate>
      }
    >
      <ErrorBox error={req.error ?? stored.error} title="Telemetry request failed" />
      {values && values.length > 0 ? (
        <dl className="text-sm">
          {values.map((v, i) => (
            <div key={`${v.channel}-${v.type}-${i}`} className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-zinc-800/60 py-1 last:border-0">
              <dt className="text-zinc-300">
                {v.name || `type ${v.type}`} <span className="text-xs text-zinc-400">channel {v.channel}</span>
              </dt>
              <dd className="text-right font-mono text-xs text-zinc-100">{lppValueText(lppInUnits(v, units))}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="text-sm text-zinc-300">{values ? 'The node returned no telemetry values.' : 'No telemetry stored or requested yet.'}</p>
      )}
    </Card>
  )
}
