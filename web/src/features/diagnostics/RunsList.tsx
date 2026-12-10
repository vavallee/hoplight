// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { api } from '../../api/client'
import { qk } from '../../api/queryKeys'
import type { DiagRun } from '../../api/types'
import { Badge } from '../../components/Badge'
import { Card } from '../../components/Card'
import { EmptyState } from '../../components/EmptyState'
import { ErrorBox } from '../../components/ErrorBox'
import { HopPath, NodeName } from '../../components/NodeName'
import { RelativeTime, useNow } from '../../components/RelativeTime'
import { LoadingBlock } from '../../components/Spinner'
import { Table, TableContainer, TBody, Td, Th, THead, Tr } from '../../components/Table'
import { duration } from '../../lib/format'
import { isLinkTestParams, isRepeatTraceParams, kindLabel, RUN_STATUS_TONE, runDurationMs } from './shared'

function Target({ run }: { run: DiagRun }) {
  const p = run.params
  if (isLinkTestParams(p)) {
    return (
      <span className="inline-flex flex-wrap items-center gap-1">
        <NodeName id={p.repeater} link={false} />
        {p.target && (
          <>
            <span className="text-zinc-600">↔</span>
            <NodeName id={p.target} link={false} />
          </>
        )}
      </span>
    )
  }
  if (isRepeatTraceParams(p)) {
    return (
      <span className="inline-flex items-center gap-2">
        <HopPath hops={p.hops} link={false} />
        <span className="text-xs text-zinc-500">×{p.count}</span>
      </span>
    )
  }
  return <span className="text-zinc-500">—</span>
}

function outcome(run: DiagRun): string {
  const s = run.result?.summary
  if (!s?.length) return ''
  return s.map((x) => `${x.successes}/${x.attempts}`).join(' · ')
}

export function RunsList() {
  const nav = useNavigate()
  const now = useNow()
  const q = useQuery({ queryKey: qk.diagRuns, queryFn: () => api.diagRuns(100) })
  return (
    <Card title="Diagnostic runs" subtitle="Link tests and repeated traces, newest first" flush>
      {q.isLoading && <LoadingBlock />}
      {q.isError && <ErrorBox error={q.error} className="m-4" />}
      {q.data && q.data.length === 0 && <EmptyState title="No diagnostic runs yet" hint="Start a link test or a repeated trace." />}
      {q.data && q.data.length > 0 && (
        <TableContainer label="Diagnostic runs" maxHeight="calc(100dvh - 14rem)">
          <Table>
            <THead>
              <tr>
                <Th>ID</Th>
                <Th>Kind</Th>
                <Th>Status</Th>
                <Th>Target</Th>
                <Th>OK traces</Th>
                <Th>Started</Th>
                <Th className="text-right">Duration</Th>
              </tr>
            </THead>
            <TBody>
              {q.data.map((r) => (
                <Tr key={r.id} onClick={() => nav(`/diagnostics/runs/${r.id}`)} aria-label={`Open run ${r.id}`}>
                  <Td className="font-mono text-xs text-zinc-400">#{r.id}</Td>
                  <Td className="whitespace-nowrap">{kindLabel(r.kind)}</Td>
                  <Td>
                    <Badge tone={RUN_STATUS_TONE[r.status] ?? 'neutral'}>{r.status}</Badge>
                  </Td>
                  <Td className="max-w-96">
                    <Target run={r} />
                  </Td>
                  <Td className="font-mono text-xs">{outcome(r) || <span className="text-zinc-600">—</span>}</Td>
                  <Td className="text-xs whitespace-nowrap text-zinc-400">
                    <RelativeTime ms={r.started_at} />
                  </Td>
                  <Td className="text-right font-mono text-xs">{duration(runDurationMs(r, now) / 1000)}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </TableContainer>
      )}
    </Card>
  )
}
