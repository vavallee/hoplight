// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { skipToken, useQuery, useQueryClient } from '@tanstack/react-query'
import { Thermometer } from 'lucide-react'
import { api } from '../../../api/client'
import { qk } from '../../../api/queryKeys'
import type { Contact, LPPValue } from '../../../api/types'
import { Gate } from '../../../auth/Gate'
import { Button } from '../../../components/Button'
import { Card } from '../../../components/Card'
import { ErrorBox } from '../../../components/ErrorBox'
import { RelativeTime } from '../../../components/RelativeTime'
import { Table, TBody, Td, Th, THead, Tr } from '../../../components/Table'
import { lppInUnits } from '../../../lib/format'
import { useUnits } from '../../../lib/units'
import { RequestPhase, useRequest } from '../workbench/manage/useRequest'
import { lppValueText } from '../nodeUtils'

export function TelemetryCard({ contact }: { contact: Contact }) {
  const key = contact.public_key
  const qc = useQueryClient()
  const [units] = useUnits()
  const cached = useQuery<LPPValue[]>({ queryKey: qk.repeaterTelemetry(key), queryFn: skipToken, staleTime: Infinity })
  const req = useRequest(contact, 'telemetry', () => api.repeaterTelemetry(key), {
    onSuccess: (v) => qc.setQueryData(qk.repeaterTelemetry(key), v),
  })
  const values = cached.data
  return (
    <Card
      title="Telemetry"
      subtitle={values ? <>Updated <RelativeTime ms={cached.dataUpdatedAt} /></> : 'Sensor values reported by the node (Cayenne LPP)'}
      flush
      actions={
        <Gate perm="network:diagnose" mode="disable">
          <Button size="sm" icon={<Thermometer className="h-3.5 w-3.5" />} loading={req.isPending} onClick={() => req.mutate()}>
            Request telemetry
          </Button>
        </Gate>
      }
    >
      <div className="px-4 pt-2">
        <RequestPhase text={req.phase} />
      </div>
      {req.error ? (
        <div className="p-4">
          <ErrorBox error={req.error} title="Telemetry request failed" />
        </div>
      ) : null}
      {values && values.length > 0 ? (
        <Table>
          <THead>
            <tr>
              <Th className="w-16">Ch</Th>
              <Th>Sensor</Th>
              <Th className="text-right">Value</Th>
            </tr>
          </THead>
          <TBody>
            {values.map((v, i) => (
              <Tr key={`${v.channel}-${v.type}-${i}`}>
                <Td className="font-mono text-xs text-zinc-400">{v.channel}</Td>
                <Td>{v.name || `type ${v.type}`}</Td>
                <Td className="text-right font-mono text-xs">{lppValueText(lppInUnits(v, units))}</Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      ) : (
        <p className="p-4 text-sm text-zinc-400">{values ? 'The node returned no telemetry values.' : 'No telemetry requested yet.'}</p>
      )}
    </Card>
  )
}
