// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { api } from '../../../api/client'
import { qk } from '../../../api/queryKeys'
import type { DiagRun } from '../../../api/types'
import { Badge } from '../../../components/Badge'
import { Card } from '../../../components/Card'
import { EmptyState } from '../../../components/EmptyState'
import { ErrorBox } from '../../../components/ErrorBox'
import { LoadingBlock } from '../../../components/Spinner'
import { Table, TableContainer, TBody, Td, Th, THead } from '../../../components/Table'
import { absoluteTime } from '../../../lib/format'
import { kindLabel, RUN_STATUS_TONE } from '../../diagnostics/shared'
import { runFigures } from './runFigures'

/**
 * This repeater's link tests and repeated traces (GET /diag/runs?repeater=),
 * newest first, with the figures each took before and after: trace replies,
 * median SNR per hop, the repeater's noise floor and neighbours that appeared
 * or disappeared. Each links to its full report.
 */
export function RunList({ contactKey }: { contactKey: string }) {
  const q = useQuery({ queryKey: qk.diagRunsFor(contactKey), queryFn: () => api.diagRunsFor(contactKey, 30) })
  const runs: DiagRun[] = q.data ?? []
  return (
    <Card title="Link tests and traces for this repeater" subtitle="Run these before and after a change to get a measurement of the link at one moment" flush>
      {q.isLoading && <LoadingBlock />}
      {q.isError && <ErrorBox error={q.error} className="m-4" />}
      {q.data && runs.length === 0 && (
        <div className="p-4">
          <EmptyState title="No link tests or traces for this repeater yet" hint="Start a link test from the actions above, or from Diagnostics." />
        </div>
      )}
      {runs.length > 0 && (
        <TableContainer label="Runs for this repeater" maxHeight="28rem">
          <Table>
            <THead>
              <tr>
                <Th>Run</Th>
                <Th>Started</Th>
                <Th>Trace replies</Th>
                <Th>Median SNR per hop</Th>
                <Th>Noise floor</Th>
                <Th>Neighbour table</Th>
                <Th>Report</Th>
              </tr>
            </THead>
            <TBody>
              {runs.map((r) => {
                const f = runFigures(r)
                return (
                  <tr key={r.id}>
                    <Td className="align-top">
                      <div className="space-y-1">
                        <p className="text-sm text-zinc-100">
                          {kindLabel(r.kind)} <span className="font-mono text-xs text-zinc-400">#{r.id}</span>
                        </p>
                        <Badge tone={RUN_STATUS_TONE[r.status] ?? 'neutral'}>{r.status}</Badge>
                      </div>
                    </Td>
                    <Td className="align-top text-xs whitespace-nowrap text-zinc-300">{absoluteTime(r.started_at)}</Td>
                    <Td className="align-top font-mono text-xs tabular-nums">
                      {f.traces.length === 0 ? <span className="text-zinc-500">—</span> : f.traces.map((t) => <p key={t.test}>{f.traces.length > 1 ? `${t.test}: ` : ''}{t.ok} of {t.attempts}</p>)}
                    </Td>
                    <Td className="align-top font-mono text-xs tabular-nums">
                      {f.traces.every((t) => t.medianSnr.length === 0) ? <span className="text-zinc-500">—</span> : f.traces.map((t) => <p key={t.test}>{f.traces.length > 1 ? `${t.test}: ` : ''}{t.medianSnr.map((v) => v.toFixed(1)).join(', ')} dB</p>)}
                    </Td>
                    <Td className="align-top font-mono text-xs tabular-nums">
                      {f.noise.before === null && f.noise.after === null ? <span className="text-zinc-500">—</span> : `${f.noise.before ?? '?'} to ${f.noise.after ?? '?'} dBm`}
                    </Td>
                    <Td className="align-top text-xs text-zinc-300">
                      {r.result?.neighbors_change ? `${f.gained.length} appeared, ${f.lost.length} gone, ${f.snrChanged} SNR changed` : <span className="text-zinc-500">—</span>}
                    </Td>
                    <Td className="align-top">
                      <Link to={`/diagnostics/runs/${r.id}`} className="text-xs text-emerald-400 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-emerald-500">
                        Open report<span className="sr-only"> for run {r.id}</span>
                      </Link>
                    </Td>
                  </tr>
                )
              })}
            </TBody>
          </Table>
        </TableContainer>
      )}
    </Card>
  )
}
