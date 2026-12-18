// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useMutation, useQuery } from '@tanstack/react-query'
import { Play, RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { api } from '../../api/client'
import { useContactIndex } from '../../api/hooks'
import { qk } from '../../api/queryKeys'
import type { TraceResult } from '../../api/types'
import { Gate } from '../../auth/Gate'
import { Badge } from '../../components/Badge'
import { Button } from '../../components/Button'
import { Card } from '../../components/Card'
import { EmptyState } from '../../components/EmptyState'
import { ErrorBox } from '../../components/ErrorBox'
import { HopPath } from '../../components/NodeName'
import { RelativeTime } from '../../components/RelativeTime'
import { SnrPill } from '../../components/SignalPill'
import { LoadingBlock } from '../../components/Spinner'
import { Table, TableContainer, TBody, Td, Th, THead, Tr } from '../../components/Table'
import { HopBuilder } from './HopBuilder'
import { HASH_SIZES, hopSnrLabel, truncateHops, validateHops, type HashSize } from './shared'
import { SnrBarChart } from './SnrBarChart'

export function TraceResultView({ res }: { res: TraceResult }) {
  const idx = useContactIndex()
  const snrs = res.snrs ?? []
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        {res.ok ? <Badge tone="emerald">reply received</Badge> : <Badge tone="red">no reply</Badge>}
        <span className="text-zinc-400">
          {res.ok ? 'round trip' : 'gave up after'} <span className="font-mono text-zinc-200">{res.duration_ms} ms</span>
        </span>
        <span className="text-zinc-400">
          hash size <span className="font-mono text-zinc-200">{res.hash_size}B</span>
        </span>
        <span className="min-w-0 text-zinc-400">
          path <HopPath hops={res.path} />
        </span>
      </div>
      {res.error && <ErrorBox error={res.error} title="Trace failed" />}
      {snrs.length > 0 && (
        <>
          <SnrBarChart data={snrs.map((s, i) => ({ label: hopSnrLabel(res.path, i, idx.label), snr: s }))} />
          <p className="text-xs text-zinc-500">
            Each bar is the SNR at which that relay heard the trace from the previous hop. The last bar is our own reception of the return
            leg from the final relay.
          </p>
        </>
      )}
    </div>
  )
}

export function TraceTool() {
  const [params] = useSearchParams()
  // Opened from a repeater's page: start with a path to that repeater, at the
  // widest hash the prefix allows.
  const preset = (params.get('hops') ?? '').toLowerCase().split(',').filter((h) => /^[0-9a-f]{2,8}$/.test(h))
  const [hops, setHops] = useState<string[]>(preset)
  const shortest = preset.length ? Math.min(...preset.map((h) => h.length / 2)) : 1
  const [hashSize, setHashSize] = useState<HashSize>(shortest >= 4 ? 4 : shortest >= 2 ? 2 : 1)
  const error = validateHops(hops, hashSize)
  const history = useQuery({ queryKey: qk.traces, queryFn: () => api.traces(100) })
  const run = useMutation({ mutationFn: () => api.trace({ hops: truncateHops(hops, hashSize), hash_size: hashSize }) })

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <Card
        title="Trace path"
        subtitle="Sends a TRACE packet along the chosen relays and records the SNR each hop heard it at."
        actions={
          <Gate perm="network:diagnose" mode="disable">
            <Button variant="primary" size="sm" icon={<Play className="h-3.5 w-3.5" />} disabled={!!error} loading={run.isPending} onClick={() => run.mutate()}>
              Run trace
            </Button>
          </Gate>
        }
      >
        <HopBuilder hops={hops} onChange={setHops} hashSize={hashSize} onHashSize={setHashSize} />
      </Card>
      <Card title="Result">
        {run.isPending && <LoadingBlock label="Waiting for the trace to return…" />}
        {run.isError && <ErrorBox error={run.error} title="Trace failed" />}
        {run.data && !run.isPending && <TraceResultView res={run.data} />}
        {!run.data && !run.isPending && !run.isError && <EmptyState title="No trace run yet" hint="Build a path and run a trace to see per-hop SNR." />}
      </Card>
      <Card title="Trace history" subtitle="Live: traces run by anyone, including diagnostic runs" flush className="xl:col-span-2">
        {history.isLoading && <LoadingBlock />}
        {history.isError && <ErrorBox error={history.error} className="m-4" />}
        {history.data && history.data.length === 0 && <EmptyState title="No traces recorded" />}
        {history.data && history.data.length > 0 && (
          <TableContainer maxHeight="28rem" label="Trace history">
            <Table>
              <THead>
                <tr>
                  <Th>Time</Th>
                  <Th>Path</Th>
                  <Th>Hash</Th>
                  <Th>Result</Th>
                  <Th>SNR per hop</Th>
                  <Th className="text-right">RTT</Th>
                  <Th>Run</Th>
                  <Th>
                    <span className="sr-only">Actions</span>
                  </Th>
                </tr>
              </THead>
              <TBody>
                {history.data.map((t) => (
                  <Tr key={t.id}>
                    <Td className="whitespace-nowrap text-xs text-zinc-400">
                      <RelativeTime ms={t.ts} />
                    </Td>
                    <Td className="max-w-80">
                      <HopPath hops={t.path} />
                    </Td>
                    <Td className="font-mono text-xs">{t.hash_size}B</Td>
                    <Td>
                      {t.ok ? (
                        <Badge tone="emerald">ok</Badge>
                      ) : (
                        <span title={t.error}>
                          <Badge tone="red">failed</Badge>
                        </span>
                      )}
                    </Td>
                    <Td>
                      <span className="inline-flex flex-wrap gap-1">
                        {(t.snrs ?? []).map((s, i) => (
                          <SnrPill key={i} snr={s} />
                        ))}
                        {!t.ok && t.error && <span className="max-w-60 truncate text-xs text-red-300" title={t.error}>{t.error}</span>}
                      </span>
                    </Td>
                    <Td className="text-right font-mono text-xs">{t.ok && t.duration_ms !== null ? `${t.duration_ms} ms` : '—'}</Td>
                    <Td className="text-xs">
                      {t.run_id ? (
                        <Link className="text-emerald-400 hover:underline" to={`/diagnostics/runs/${t.run_id}`}>
                          #{t.run_id}
                        </Link>
                      ) : (
                        <span className="text-zinc-600">—</span>
                      )}
                    </Td>
                    <Td>
                      <Button
                        size="xs"
                        variant="ghost"
                        icon={<RotateCcw className="h-3 w-3" />}
                        onClick={() => {
                          setHops(t.path)
                          setHashSize((HASH_SIZES as number[]).includes(t.hash_size) ? (t.hash_size as HashSize) : 1)
                        }}
                        title="Load this path into the builder"
                      >
                        Load
                      </Button>
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          </TableContainer>
        )}
      </Card>
    </div>
  )
}
