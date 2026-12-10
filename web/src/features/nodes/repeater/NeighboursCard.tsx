// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Radar } from 'lucide-react'
import { useMemo } from 'react'
import { api } from '../../../api/client'
import { qk } from '../../../api/queryKeys'
import type { Contact } from '../../../api/types'
import { Gate } from '../../../auth/Gate'
import { Button } from '../../../components/Button'
import { Card } from '../../../components/Card'
import { KeyPrefix } from '../../../components/CopyText'
import { EmptyState } from '../../../components/EmptyState'
import { ErrorBox } from '../../../components/ErrorBox'
import { NodeName } from '../../../components/NodeName'
import { RelativeTime } from '../../../components/RelativeTime'
import { SnrPill } from '../../../components/SignalPill'
import { Table, TableContainer, TBody, Td, Th, THead, Tr } from '../../../components/Table'
import { duration } from '../../../lib/format'

export function NeighboursCard({ contact }: { contact: Contact }) {
  const key = contact.public_key
  const qc = useQueryClient()
  const stored = useQuery({ queryKey: qk.storedNeighbours(key), queryFn: () => api.storedNeighbours(key) })
  const fetchN = useMutation({
    mutationFn: () => api.fetchNeighbours(key),
    onSuccess: (ns) => {
      qc.setQueryData(qk.storedNeighbours(key), ns)
      void qc.invalidateQueries({ queryKey: qk.networkNeighbours })
      void qc.invalidateQueries({ queryKey: qk.topologyAll })
    },
  })
  const rows = useMemo(() => (stored.data ?? []).slice().sort((a, b) => (b.snr ?? -99) - (a.snr ?? -99)), [stored.data])
  const fetchedAt = rows[0]?.ts
  return (
    <Card
      title="Neighbours"
      subtitle={fetchedAt ? <>Table from <RelativeTime ms={fetchedAt} /> · SNR at which this repeater hears each neighbour</> : 'Zero-hop neighbours this repeater hears'}
      flush
      actions={
        <Gate perm="network:diagnose" mode="disable">
          <Button size="sm" icon={<Radar className="h-3.5 w-3.5" />} loading={fetchN.isPending} onClick={() => fetchN.mutate()}>
            Fetch neighbours
          </Button>
        </Gate>
      }
    >
      {(fetchN.error || stored.error) && (
        <div className="p-4">
          <ErrorBox error={fetchN.error ?? stored.error} title="Neighbour request failed" />
        </div>
      )}
      {fetchN.isPending && <p className="px-4 pt-3 text-xs text-zinc-400">Fetching the neighbour table page by page; this can take a while on busy repeaters…</p>}
      {rows.length === 0 ? (
        <EmptyState title="No neighbour table stored" hint="Fetch it from the repeater (requires login on most firmware)." />
      ) : (
        <TableContainer maxHeight="24rem" label="Neighbours">
          <Table>
            <THead>
              <tr>
                <Th>Neighbour</Th>
                <Th className="hidden sm:table-cell">Key</Th>
                <Th>SNR</Th>
                <Th className="text-right">Last heard</Th>
              </tr>
            </THead>
            <TBody>
              {rows.map((n) => (
                <Tr key={n.neighbor}>
                  <Td>
                    <NodeName id={n.neighbor} />
                  </Td>
                  <Td className="hidden sm:table-cell">
                    <KeyPrefix value={n.neighbor} chars={12} />
                  </Td>
                  <Td>
                    <SnrPill snr={n.snr} />
                  </Td>
                  <Td className="text-right text-xs text-zinc-300">{n.heard_secs_ago !== null ? `${duration(n.heard_secs_ago)} ago` : '—'}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </TableContainer>
      )}
    </Card>
  )
}
