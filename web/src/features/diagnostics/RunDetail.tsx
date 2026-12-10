// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useMutation, useQuery } from '@tanstack/react-query'
import { ArrowLeft, Square } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { Link } from 'react-router'
import { api } from '../../api/client'
import { qk } from '../../api/queryKeys'
import type { DiagRun } from '../../api/types'
import { Gate } from '../../auth/Gate'
import { Badge } from '../../components/Badge'
import { Button } from '../../components/Button'
import { Card } from '../../components/Card'
import { ErrorBox } from '../../components/ErrorBox'
import { KeyValueList, type KV } from '../../components/KeyValue'
import { HopPath, NodeName } from '../../components/NodeName'
import { RelativeTime, useNow } from '../../components/RelativeTime'
import { LoadingBlock, Spinner } from '../../components/Spinner'
import { useToast } from '../../components/Toast'
import { absoluteTime, clockTime, duration } from '../../lib/format'
import { RunReport } from './RunReport'
import { isLinkTestParams, isRepeatTraceParams, kindLabel, RUN_STATUS_TONE, runDurationMs } from './shared'

function paramItems(run: DiagRun): KV[] {
  const p = run.params
  if (isLinkTestParams(p)) {
    return [
      { k: 'Repeater', v: <NodeName id={p.repeater} showPrefix /> },
      { k: 'Target', v: p.target ? <NodeName id={p.target} showPrefix /> : <span className="text-zinc-500">none (trace A only)</span> },
      { k: 'Traces A / B', v: `${p.traces_a} / ${p.traces_b}` },
      { k: 'Spacing', v: `${p.spacing_secs}s` },
      { k: 'Discover wait', v: p.skip_cli ? 'skipped' : `${p.discover_wait_secs}s` },
      { k: 'Steps', v: [p.login && 'login', !p.no_clock_sync && 'clock sync', !p.skip_cli && 'CLI'].filter(Boolean).join(', ') || 'traces only' },
    ]
  }
  if (isRepeatTraceParams(p)) {
    return [
      { k: 'Path', v: <HopPath hops={p.hops} /> },
      { k: 'Hash size', v: `${p.hash_size}B` },
      { k: 'Count', v: p.count },
      { k: 'Spacing', v: `${p.spacing_secs}s` },
    ]
  }
  return []
}

/** Traces done vs planned, for the progress bar. */
function progress(run: DiagRun): { done: number; total: number } | null {
  const r = run.result ?? {}
  if (isLinkTestParams(run.params)) {
    const total = run.params.traces_a + (run.params.target ? run.params.traces_b : 0)
    return { done: (r.trace_a?.length ?? 0) + (r.trace_b?.length ?? 0), total }
  }
  if (isRepeatTraceParams(run.params)) return { done: r.attempts?.length ?? 0, total: run.params.count }
  return null
}

function LogView({ lines, live }: { lines: { ts: number; msg: string }[]; live: boolean }) {
  const ref = useRef<HTMLOListElement>(null)
  useEffect(() => {
    const el = ref.current
    if (el && live) el.scrollTop = el.scrollHeight
  }, [lines.length, live])
  if (lines.length === 0) return <p className="text-xs text-zinc-500">No log lines yet.</p>
  return (
    <ol ref={ref} aria-label="Run log" aria-live={live ? 'polite' : undefined} className="max-h-72 overflow-y-auto rounded-md border border-zinc-800 bg-zinc-950 p-2 font-mono text-xs leading-5">
      {lines.map((l, i) => (
        <li key={i} className="flex gap-2">
          <span className="shrink-0 text-zinc-600">{clockTime(l.ts)}</span>
          <span className="min-w-0 break-words text-zinc-300">{l.msg}</span>
        </li>
      ))}
    </ol>
  )
}

export function RunDetail({ id }: { id: number }) {
  const toast = useToast()
  const now = useNow()
  const q = useQuery({
    queryKey: qk.diagRun(id),
    queryFn: () => api.diagRun(id),
    // The WS may have seeded this entry without params; always load the record.
    refetchOnMount: 'always',
    // Live progress arrives over the WebSocket; polling is only a fallback.
    refetchInterval: (query) => (query.state.data?.status === 'running' ? 10_000 : false),
  })
  const cancel = useMutation({
    mutationFn: () => api.cancelDiagRun(id),
    onSuccess: () => toast.info('Cancelling run', `Run #${id} stops after the current step.`),
    onError: (e) => toast.error('Could not cancel', e),
  })

  if (q.isLoading) return <LoadingBlock />
  if (q.isError || !q.data) return <ErrorBox error={q.error} title={`Could not load run #${id}`} />
  const run = q.data
  const running = run.status === 'running'
  const log = run.result?.log ?? []
  const step = log.length ? log[log.length - 1].msg : running ? 'starting…' : ''
  const prog = progress(run)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <Link to="/diagnostics/runs" className="inline-flex items-center gap-1 text-sm text-zinc-400 hover:text-zinc-100">
            <ArrowLeft className="h-4 w-4" /> Runs
          </Link>
          <h2 className="text-base font-semibold text-zinc-100">
            {kindLabel(run.kind)} <span className="font-mono text-zinc-400">#{run.id}</span>
          </h2>
          <Badge tone={RUN_STATUS_TONE[run.status] ?? 'neutral'}>{run.status}</Badge>
        </div>
        {running && (
          <Gate perm="network:diagnose" mode="disable">
            <Button variant="danger" size="sm" icon={<Square className="h-3.5 w-3.5" />} loading={cancel.isPending} onClick={() => cancel.mutate()}>
              Cancel run
            </Button>
          </Gate>
        )}
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <Card title="Run">
          <KeyValueList
            items={[
              { k: 'Started', v: <span title={absoluteTime(run.started_at)}><RelativeTime ms={run.started_at} /></span> },
              { k: 'Finished', v: run.finished_at ? <RelativeTime ms={run.finished_at} /> : '—', hidden: running },
              { k: 'Duration', v: duration(runDurationMs(run, now) / 1000) },
              ...paramItems(run),
            ]}
          />
        </Card>
        <Card
          title="Progress"
          subtitle={
            running ? (
              <span className="inline-flex items-center gap-2">
                <Spinner size="xs" /> <span className="text-zinc-300">{step}</span>
              </span>
            ) : (
              step
            )
          }
        >
          {prog && prog.total > 0 && (
            <div className="mb-3">
              <div className="mb-1 flex justify-between text-xs text-zinc-400">
                <span>Traces</span>
                <span className="font-mono">
                  {prog.done} / {prog.total}
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded bg-zinc-800" role="progressbar" aria-valuemin={0} aria-valuemax={prog.total} aria-valuenow={prog.done} aria-label="Traces completed">
                <div className="h-full bg-emerald-500 transition-all" style={{ width: `${Math.min(100, (prog.done / prog.total) * 100)}%` }} />
              </div>
            </div>
          )}
          <LogView lines={log} live={running} />
        </Card>
      </div>

      {run.result && <RunReport result={run.result} repeatPath={isRepeatTraceParams(run.params) ? run.params.hops : undefined} />}
    </div>
  )
}
