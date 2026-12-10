// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Radar } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { api } from '../../api/client'
import { useContactIndex } from '../../api/hooks'
import { qk } from '../../api/queryKeys'
import type { DiscoverEntry } from '../../api/types'
import { Gate } from '../../auth/Gate'
import { NodeTypeBadge } from '../../components/Badge'
import { Button } from '../../components/Button'
import { Card } from '../../components/Card'
import { KeyPrefix } from '../../components/CopyText'
import { EmptyState } from '../../components/EmptyState'
import { Checkbox, Field, Input } from '../../components/Field'
import { ErrorBox } from '../../components/ErrorBox'
import { RssiPill, SnrPill } from '../../components/SignalPill'
import { Spinner } from '../../components/Spinner'
import { Table, TableContainer, TBody, Td, Th, THead, Tr } from '../../components/Table'
import { NODE_TYPES } from '../../lib/nodes'

/** WS entries carry the numeric node type as a string; API results carry the name. */
function entryType(t: string): number | string {
  return /^\d+$/.test(t) ? Number(t) : t
}

function DiscoverTable({ rows, label }: { rows: DiscoverEntry[]; label: string }) {
  const idx = useContactIndex()
  const sorted = [...rows].sort((a, b) => (b.snr_us ?? -99) - (a.snr_us ?? -99))
  return (
    <TableContainer label={label} maxHeight="32rem">
      <Table>
        <THead>
          <tr>
            <Th>Node</Th>
            <Th>Key</Th>
            <Th>Type</Th>
            <Th title="SNR at which we heard their response">We heard them</Th>
            <Th title="SNR at which they heard our request">They heard us</Th>
            <Th>RSSI (us)</Th>
          </tr>
        </THead>
        <TBody>
          {sorted.map((r) => {
            const c = r.public_key ? idx.byKey.get(r.public_key) : idx.resolve(r.key)
            const name = r.name || c?.name
            return (
              <Tr key={r.key}>
                <Td>
                  {c ? (
                    <Link to={`/nodes/${c.public_key}`} className="text-zinc-100 hover:text-emerald-400 hover:underline">
                      {name || c.public_key.slice(0, 8)}
                    </Link>
                  ) : (
                    <span className="text-zinc-400">{name || 'unknown node'}</span>
                  )}
                </Td>
                <Td>
                  <KeyPrefix value={r.public_key || r.key} />
                </Td>
                <Td>
                  <NodeTypeBadge type={entryType(r.type)} />
                </Td>
                <Td>
                  <SnrPill snr={r.snr_us} />
                </Td>
                <Td>
                  <SnrPill snr={r.snr_them} />
                </Td>
                <Td>
                  <RssiPill rssi={r.rssi_us} />
                </Td>
              </Tr>
            )
          })}
        </TBody>
      </Table>
    </TableContainer>
  )
}

export function DiscoverTool() {
  const qc = useQueryClient()
  const [types, setTypes] = useState<number[]>([2])
  const [windowSecs, setWindowSecs] = useState(8)
  const live = useQuery<DiscoverEntry[]>({ queryKey: qk.liveDiscover, queryFn: () => [], staleTime: Infinity, initialData: [] })
  const run = useMutation({
    mutationFn: () => {
      qc.setQueryData<DiscoverEntry[]>(qk.liveDiscover, [])
      const mask = types.reduce((m, t) => m | (1 << t), 0)
      return api.discover({ type_filter: mask, window_secs: windowSecs })
    },
  })
  const badWindow = !(windowSecs >= 1 && windowSecs <= 30)

  return (
    <div className="space-y-4">
      <Card
        title="Neighbour discovery"
        subtitle="Broadcasts a zero-hop discover request; nodes in direct range reply. Shows both link directions."
        actions={
          <Gate perm="network:diagnose" mode="disable">
            <Button variant="primary" size="sm" icon={<Radar className="h-3.5 w-3.5" />} disabled={types.length === 0 || badWindow} loading={run.isPending} onClick={() => run.mutate()}>
              Discover
            </Button>
          </Gate>
        }
      >
        <div className="flex flex-wrap items-end gap-6">
          <fieldset className="space-y-1">
            <legend className="mb-1 text-xs font-medium text-zinc-300">Node types</legend>
            <div className="flex flex-wrap gap-4">
              {NODE_TYPES.map((t) => (
                <Checkbox
                  key={t.value}
                  label={t.label}
                  checked={types.includes(t.value)}
                  onChange={(on) => setTypes((xs) => (on ? [...xs, t.value] : xs.filter((x) => x !== t.value)))}
                />
              ))}
            </div>
          </fieldset>
          <Field label="Listen window (s)" error={badWindow ? 'Must be 1–30' : undefined} className="w-36">
            {(id, d) => <Input id={id} aria-describedby={d} type="number" min={1} max={30} value={Number.isFinite(windowSecs) ? windowSecs : ''} onChange={(e) => setWindowSecs(e.target.valueAsNumber)} />}
          </Field>
        </div>
      </Card>

      {run.isPending && (
        <Card title={<span className="inline-flex items-center gap-2"><Spinner size="xs" /> Listening for responses…</span>} flush>
          {live.data.length === 0 ? <EmptyState title="No responses yet" /> : <DiscoverTable rows={live.data} label="Live discover responses" />}
        </Card>
      )}
      {run.isError && <ErrorBox error={run.error} title="Discovery failed" />}
      {run.data && !run.isPending && (
        <Card title={`${run.data.length} node${run.data.length === 1 ? '' : 's'} responded`} flush>
          {run.data.length === 0 ? (
            <EmptyState title="No nodes responded" hint="Nothing of the selected types is in direct range, or replies were lost. Try a longer window." />
          ) : (
            <DiscoverTable rows={run.data} label="Discover results" />
          )}
        </Card>
      )}
    </div>
  )
}
