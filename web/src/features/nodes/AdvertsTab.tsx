// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { api } from '../../api/client'
import { qk } from '../../api/queryKeys'
import type { Contact } from '../../api/types'
import { Badge } from '../../components/Badge'
import { Card } from '../../components/Card'
import { EmptyState } from '../../components/EmptyState'
import { ErrorBox } from '../../components/ErrorBox'
import { Segmented } from '../../components/Field'
import { HopPath } from '../../components/NodeName'
import { RelativeTime } from '../../components/RelativeTime'
import { RssiPill, SnrPill } from '../../components/SignalPill'
import { LoadingBlock } from '../../components/Spinner'
import { Table, TableContainer, TBody, Td, Th, THead, Tr } from '../../components/Table'
import { absoluteTime, clockTime } from '../../lib/format'
import { ROUTE_NAMES, splitHops } from '../../lib/nodes'
import { chartTheme } from './nodeUtils'

const WINDOWS = [
  { value: '24h', label: '24h' },
  { value: '168h', label: '7d' },
  { value: '720h', label: '30d' },
]

export function AdvertsTab({ contact }: { contact: Contact }) {
  const [since, setSince] = useState('168h')
  const q = useQuery({
    queryKey: [...qk.contactAdverts(contact.public_key), since],
    queryFn: () => api.contactAdverts(contact.public_key, since, 500),
  })
  const rows = useMemo(() => q.data ?? [], [q.data])
  const chart = useMemo(
    () =>
      rows
        .filter((r) => r.snr !== null)
        .map((r) => ({ ts: r.heard_at, snr: r.snr, hops: r.path_len }))
        .reverse(),
    [rows],
  )
  const stats = useMemo(() => {
    const direct = rows.filter((r) => r.path_len === 0).length
    const hops = rows.map((r) => r.path_len)
    return { n: rows.length, direct, minHops: hops.length ? Math.min(...hops) : null, maxHops: hops.length ? Math.max(...hops) : null }
  }, [rows])

  return (
    <div className="space-y-4">
      <Card
        title="Advert observations"
        subtitle={rows.length ? `${stats.n} heard · ${stats.direct} direct (0 hops) · hops ${stats.minHops}–${stats.maxHops}` : 'Each time this node’s advert reached us, and how'}
        actions={<Segmented label="Time window" value={since} onChange={setSince} options={WINDOWS} />}
        flush
      >
        {q.isLoading ? (
          <LoadingBlock />
        ) : q.error ? (
          <div className="p-4">
            <ErrorBox error={q.error} />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState title="No adverts heard in this window" />
        ) : (
          <>
            {chart.length > 1 && (
              <div className="h-40 border-b border-zinc-800 px-2 pt-3" aria-label="Advert SNR over time" role="img">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chart} margin={{ top: 4, right: 12, bottom: 0, left: -12 }}>
                    <CartesianGrid stroke={chartTheme.grid} strokeDasharray="3 3" />
                    <XAxis dataKey="ts" type="number" domain={['dataMin', 'dataMax']} tickFormatter={(v: number) => clockTime(v).slice(0, 5)} stroke={chartTheme.axis} fontSize={11} />
                    <YAxis stroke={chartTheme.axis} fontSize={11} unit=" dB" width={56} />
                    <Tooltip contentStyle={chartTheme.tooltip} labelFormatter={(v) => absoluteTime(Number(v))} formatter={(v) => [`${v} dB`, 'SNR']} />
                    <Line type="monotone" dataKey="snr" stroke="#34d399" strokeWidth={1.5} dot={{ r: 2 }} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
            <TableContainer maxHeight="32rem" label="Advert observations">
              <Table>
                <THead>
                  <tr>
                    <Th>Heard</Th>
                    <Th>Route</Th>
                    <Th className="text-right">Hops</Th>
                    <Th>Path</Th>
                    <Th>SNR</Th>
                    <Th className="hidden md:table-cell">RSSI</Th>
                    <Th className="hidden lg:table-cell">Advert time</Th>
                  </tr>
                </THead>
                <TBody>
                  {rows.map((r) => (
                    <Tr key={r.id}>
                      <Td className="text-xs whitespace-nowrap">
                        <RelativeTime ms={r.heard_at} />
                      </Td>
                      <Td>
                        <Badge tone={r.route_type === 1 || r.route_type === 0 ? 'sky' : 'neutral'}>{ROUTE_NAMES[r.route_type] ?? r.route_type}</Badge>
                      </Td>
                      <Td className="text-right font-mono text-xs">{r.path_len}</Td>
                      <Td className="max-w-96">
                        <HopPath hops={splitHops(r.path)} empty="direct" />
                        {r.hash_size > 1 && <span className="ml-1 text-[11px] text-zinc-500">({r.hash_size}B)</span>}
                      </Td>
                      <Td>
                        <SnrPill snr={r.snr} />
                      </Td>
                      <Td className="hidden md:table-cell">
                        <RssiPill rssi={r.rssi} />
                      </Td>
                      <Td className="hidden font-mono text-xs text-zinc-400 lg:table-cell" title="Timestamp from the node's own clock">
                        {r.advert_ts ? absoluteTime(r.advert_ts * 1000) : '—'}
                      </Td>
                    </Tr>
                  ))}
                </TBody>
              </Table>
            </TableContainer>
          </>
        )}
      </Card>
    </div>
  )
}
