// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import clsx from 'clsx'
import type { ReactNode } from 'react'
import { useContactIndex } from '../../api/hooks'
import type { CliNeighbor, CLIResult, DiagRunResult, LoginResult, StatusSnapshot, TraceAttempt, TraceSummary } from '../../api/types'
import { Badge } from '../../components/Badge'
import { Card } from '../../components/Card'
import { ErrorBox } from '../../components/ErrorBox'
import { KeyValueList } from '../../components/KeyValue'
import { HopPath, NodeName } from '../../components/NodeName'
import { SnrPill } from '../../components/SignalPill'
import { Table, TableContainer, TBody, Td, Th, THead, Tr } from '../../components/Table'
import { battery, clockTime, duration, num } from '../../lib/format'
import { hopSnrLabel } from './shared'
import { SnrBarChart } from './SnrBarChart'

// --- trace summary -------------------------------------------------------------

function SummaryTable({ summaries, pathFor }: { summaries: TraceSummary[]; pathFor: (s: TraceSummary, i: number) => string[] }) {
  const idx = useContactIndex()
  return (
    <TableContainer label="Trace summary">
      <Table>
        <THead>
          <tr>
            <Th>Test</Th>
            <Th className="text-right">Attempts</Th>
            <Th className="text-right">OK</Th>
            <Th>Hop</Th>
            <Th>Median</Th>
            <Th>Min</Th>
            <Th>Max</Th>
            <Th className="text-right">n</Th>
            <Th className="text-right">RTT min / med / max</Th>
          </tr>
        </THead>
        <TBody>
          {summaries.map((s, si) => {
            const path = pathFor(s, si)
            const rows = s.hop_stats.length ? s.hop_stats : [null]
            return rows.map((h, hi) => (
              <Tr key={`${si}-${hi}`}>
                {hi === 0 && (
                  <>
                    <Td rowSpan={rows.length} className="align-top text-sm font-medium">
                      {s.test}
                    </Td>
                    <Td rowSpan={rows.length} className="text-right align-top font-mono text-xs">
                      {s.attempts}
                    </Td>
                    <Td rowSpan={rows.length} className={clsx('text-right align-top font-mono text-xs', s.successes === 0 ? 'text-red-400' : s.successes < s.attempts ? 'text-amber-400' : 'text-emerald-400')}>
                      {s.successes}
                      {s.attempts > 0 && <span className="text-zinc-500"> ({Math.round((s.successes / s.attempts) * 100)}%)</span>}
                    </Td>
                  </>
                )}
                {h ? (
                  <>
                    <Td className="text-xs">{hopSnrLabel(path, h.index, idx.label)}</Td>
                    <Td>
                      <SnrPill snr={h.median} />
                    </Td>
                    <Td>
                      <SnrPill snr={h.min} />
                    </Td>
                    <Td>
                      <SnrPill snr={h.max} />
                    </Td>
                    <Td className="text-right font-mono text-xs">{h.n}</Td>
                  </>
                ) : (
                  <Td colSpan={5} className="text-xs text-zinc-500">
                    no successful attempts
                  </Td>
                )}
                {hi === 0 && (
                  <Td rowSpan={rows.length} className="text-right align-top font-mono text-xs whitespace-nowrap">
                    {s.rtt_ms ? `${num(s.rtt_ms.min)} / ${num(s.rtt_ms.median)} / ${num(s.rtt_ms.max)} ms` : '—'}
                  </Td>
                )}
              </Tr>
            ))
          })}
        </TBody>
      </Table>
    </TableContainer>
  )
}

function AttemptsTable({ title, attempts }: { title: string; attempts: TraceAttempt[] }) {
  return (
    <div>
      <h4 className="mb-1 px-1 text-xs font-medium tracking-wide text-zinc-400 uppercase">{title}</h4>
      <TableContainer label={title}>
        <Table>
          <THead>
            <tr>
              <Th>#</Th>
              <Th>Time</Th>
              <Th>Path</Th>
              <Th>Hash</Th>
              <Th>Result</Th>
              <Th>SNR per hop</Th>
              <Th className="text-right">RTT</Th>
            </tr>
          </THead>
          <TBody>
            {attempts.map((a, i) => (
              <Tr key={i}>
                <Td className="font-mono text-xs text-zinc-500">{i + 1}</Td>
                <Td className="font-mono text-xs text-zinc-400">{clockTime(a.ts)}</Td>
                <Td>
                  <HopPath hops={a.path} />
                </Td>
                <Td className="font-mono text-xs">{a.hash_size}B</Td>
                <Td>{a.ok ? <Badge tone="emerald">ok</Badge> : <Badge tone="red">failed</Badge>}</Td>
                <Td>
                  <span className="inline-flex flex-wrap gap-1">
                    {(a.snrs ?? []).map((s, j) => (
                      <SnrPill key={j} snr={s} />
                    ))}
                    {a.error && <span className="text-xs break-words text-red-300">{a.error}</span>}
                  </span>
                </Td>
                <Td className="text-right font-mono text-xs">{a.ok && a.rtt_ms ? `${a.rtt_ms} ms` : '—'}</Td>
              </Tr>
            ))}
          </TBody>
        </Table>
      </TableContainer>
    </div>
  )
}

// --- CLI ----------------------------------------------------------------------

function CliExchanges({ items }: { items: CLIResult[] }) {
  return (
    <ol className="space-y-2">
      {items.map((c, i) => (
        <li key={i} className="rounded-md border border-zinc-800 bg-zinc-950 p-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <code className="font-mono text-emerald-300">&gt; {c.command}</code>
            <span className="font-mono text-zinc-500">{clockTime(c.ts)}</span>
          </div>
          {c.reply !== undefined && c.reply !== '' && <pre className="mt-1 overflow-x-auto font-mono text-xs whitespace-pre-wrap text-zinc-200">{c.reply}</pre>}
          {c.error && <p className="mt-1 text-xs break-words text-red-400">{c.error}</p>}
          {!c.reply && !c.error && <p className="mt-1 text-xs text-zinc-500">(empty reply)</p>}
        </li>
      ))}
    </ol>
  )
}

// --- neighbours ---------------------------------------------------------------

function NeighbourTable({ title, rows, highlight }: { title: string; rows: CliNeighbor[]; highlight: (prefix: string) => 'added' | 'removed' | 'changed' | null }) {
  const tone = { added: 'bg-emerald-950/40', removed: 'bg-red-950/40', changed: 'bg-amber-950/30' }
  return (
    <div className="min-w-0">
      <h4 className="mb-1 px-1 text-xs font-medium tracking-wide text-zinc-400 uppercase">
        {title} <span className="text-zinc-500 normal-case">({rows.length})</span>
      </h4>
      {rows.length === 0 ? (
        <p className="px-1 text-xs text-zinc-500">none</p>
      ) : (
        <TableContainer label={title}>
          <Table>
            <THead>
              <tr>
                <Th>Neighbour</Th>
                <Th className="text-right">Heard</Th>
                <Th>SNR</Th>
              </tr>
            </THead>
            <TBody>
              {[...rows]
                .sort((a, b) => b.snr_db - a.snr_db)
                .map((n) => {
                  const h = highlight(n.prefix)
                  return (
                    <Tr key={n.prefix} className={h ? tone[h] : undefined}>
                      <Td>
                        <span className="inline-flex items-center gap-2">
                          <NodeName id={n.prefix} showPrefix />
                          {h && <span className="sr-only">({h})</span>}
                        </span>
                      </Td>
                      <Td className="text-right font-mono text-xs text-zinc-400">{duration(n.age_s)} ago</Td>
                      <Td>
                        <SnrPill snr={n.snr_db} />
                      </Td>
                    </Tr>
                  )
                })}
            </TBody>
          </Table>
        </TableContainer>
      )}
    </div>
  )
}

function Neighbours({ r }: { r: DiagRunResult }) {
  const ch = r.neighbors_change
  const added = new Set(ch?.added ?? [])
  const removed = new Set(ch?.removed ?? [])
  const changed = new Map((ch?.snr_changed ?? []).map((c) => [c.prefix, c]))
  return (
    <div className="space-y-3">
      {ch && (
        <div className="flex flex-wrap gap-2 text-xs">
          <Badge tone="emerald">{added.size} added</Badge>
          <Badge tone="red">{removed.size} removed</Badge>
          <Badge tone="amber">{changed.size} SNR changed</Badge>
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        <NeighbourTable title="Before" rows={r.neighbors_before ?? []} highlight={(p) => (removed.has(p) ? 'removed' : changed.has(p) ? 'changed' : null)} />
        <NeighbourTable title="After" rows={r.neighbors_after ?? []} highlight={(p) => (added.has(p) ? 'added' : changed.has(p) ? 'changed' : null)} />
      </div>
      {changed.size > 0 && (
        <ul className="space-y-1 text-xs">
          {[...changed.values()].map((c) => (
            <li key={c.prefix} className="flex items-center gap-2">
              <NodeName id={c.prefix} />
              <SnrPill snr={c.snr_before} />
              <span className="text-zinc-500" aria-label="to">
                →
              </span>
              <SnrPill snr={c.snr_after} />
              <span className={clsx('font-mono', c.snr_after >= c.snr_before ? 'text-emerald-400' : 'text-red-400')}>
                {c.snr_after >= c.snr_before ? '+' : ''}
                {(c.snr_after - c.snr_before).toFixed(2)} dB
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

// --- status -------------------------------------------------------------------

const STATUS_FIELDS: { key: string; label: string; fmt?: (v: number) => string; higherIsBetter?: boolean }[] = [
  { key: 'battery_mv', label: 'Battery', fmt: (v) => battery(v) },
  { key: 'uptime_secs', label: 'Uptime', fmt: (v) => duration(v) },
  { key: 'noise_floor', label: 'Noise floor', fmt: (v) => `${v} dBm`, higherIsBetter: false },
  { key: 'last_rssi', label: 'Last RSSI', fmt: (v) => `${v} dBm` },
  { key: 'last_snr', label: 'Last SNR', fmt: (v) => `${v} dB` },
  { key: 'tx_queue_len', label: 'TX queue' },
  { key: 'packets_recv', label: 'Packets received' },
  { key: 'packets_sent', label: 'Packets sent' },
  { key: 'recv_flood', label: 'Received flood' },
  { key: 'recv_direct', label: 'Received direct' },
  { key: 'sent_flood', label: 'Sent flood' },
  { key: 'sent_direct', label: 'Sent direct' },
  { key: 'flood_dups', label: 'Flood dups' },
  { key: 'direct_dups', label: 'Direct dups' },
  { key: 'err_events', label: 'Error events', higherIsBetter: false },
  { key: 'recv_errors', label: 'Receive errors', higherIsBetter: false },
  { key: 'tx_air_secs', label: 'TX airtime', fmt: (v) => duration(v) },
  { key: 'rx_air_secs', label: 'RX airtime', fmt: (v) => duration(v) },
  { key: 'posted', label: 'Posted (room)' },
  { key: 'post_push', label: 'Post push (room)' },
]

function snapNum(s: StatusSnapshot | undefined, k: string): number | undefined {
  if (!s || ('error' in s && s.error)) return undefined
  const v = (s as Record<string, unknown>)[k]
  return typeof v === 'number' ? v : undefined
}

function StatusCompare({ before, after, delta }: { before?: StatusSnapshot; after?: StatusSnapshot; delta?: Record<string, number> }) {
  const errB = before && 'error' in before && before.error ? before.error : undefined
  const errA = after && 'error' in after && after.error ? after.error : undefined
  const rows = STATUS_FIELDS.filter((f) => snapNum(before, f.key) !== undefined || snapNum(after, f.key) !== undefined)
  return (
    <div className="space-y-2">
      {errB && <ErrorBox error={errB} title="Status (before) failed" />}
      {errA && <ErrorBox error={errA} title="Status (after) failed" />}
      {rows.length > 0 && (
        <TableContainer label="Status before and after">
          <Table>
            <THead>
              <tr>
                <Th>Field</Th>
                <Th className="text-right">Before</Th>
                <Th className="text-right">After</Th>
                <Th className="text-right">Δ</Th>
              </tr>
            </THead>
            <TBody>
              {rows.map((f) => {
                const b = snapNum(before, f.key)
                const a = snapNum(after, f.key)
                const d = delta?.[f.key] ?? (a !== undefined && b !== undefined ? a - b : undefined)
                const fmt = f.fmt ?? ((v: number) => num(v))
                const bad = d !== undefined && d !== 0 && f.higherIsBetter === false && d > 0
                return (
                  <Tr key={f.key}>
                    <Td className="text-zinc-400">{f.label}</Td>
                    <Td className="text-right font-mono text-xs">{b !== undefined ? fmt(b) : '—'}</Td>
                    <Td className="text-right font-mono text-xs">{a !== undefined ? fmt(a) : '—'}</Td>
                    <Td className={clsx('text-right font-mono text-xs', d === undefined || d === 0 ? 'text-zinc-500' : bad ? 'text-amber-400' : 'text-zinc-200')}>
                      {d === undefined ? '—' : `${d > 0 ? '+' : ''}${num(d, Number.isInteger(d) ? 0 : 2)}`}
                    </Td>
                  </Tr>
                )
              })}
            </TBody>
          </Table>
        </TableContainer>
      )}
    </div>
  )
}

// --- report -------------------------------------------------------------------

function Section({ title, children, subtitle }: { title: string; children: ReactNode; subtitle?: ReactNode }) {
  return (
    <Card title={title} subtitle={subtitle}>
      {children}
    </Card>
  )
}

function isLoginResult(l: DiagRunResult['login']): l is LoginResult {
  return !!l && typeof (l as LoginResult).ok === 'boolean'
}

/** Renders a diagnostic run result; tolerant of partial (in-progress) results. */
export function RunReport({ result, repeatPath }: { result: DiagRunResult; repeatPath?: string[] }) {
  const idx = useContactIndex()
  const r = result
  const summaries = r.summary ?? []
  const pathFor = (_s: TraceSummary, i: number): string[] => {
    if (r.kind === 'repeat_trace') return repeatPath ?? r.attempts?.[0]?.path ?? []
    const src = i === 0 ? r.trace_a : r.trace_b
    return src?.find((a) => a.ok)?.path ?? src?.[0]?.path ?? []
  }
  const cli = [...(r.clock_sync ?? []), ...(r.cli ?? [])]
  const hasNeighbours = !!(r.neighbors_before || r.neighbors_after)
  const firstSummary = summaries[0]
  return (
    <div className="space-y-4">
      {r.error && <ErrorBox error={r.error} title="Run failed" />}

      {(r.companion || r.login || r.trace_hash_size !== undefined) && (
        <Section title="Context">
          <KeyValueList
            cols={2}
            items={[
              { k: 'Companion model', v: r.companion?.model, hidden: !r.companion },
              { k: 'Companion firmware', v: r.companion ? `${r.companion.firmware} (${r.companion.build})` : '', hidden: !r.companion },
              {
                k: 'Login',
                v: isLoginResult(r.login) ? (
                  r.login.ok ? (
                    <Badge tone="emerald">ok · {r.login.role}</Badge>
                  ) : (
                    <Badge tone="red">rejected</Badge>
                  )
                ) : r.login && 'error' in r.login ? (
                  <span className="text-red-300">{r.login.error}</span>
                ) : null,
                hidden: !r.login,
              },
              { k: 'Repeater firmware level', v: isLoginResult(r.login) ? r.login.firmware_level : '', hidden: !isLoginResult(r.login) },
              { k: 'Trace hash size (A)', v: r.trace_hash_size ? `${r.trace_hash_size}B` : 'none succeeded', hidden: r.trace_hash_size === undefined },
            ]}
          />
        </Section>
      )}

      {summaries.length > 0 && (
        <Section title="Trace summary" subtitle="Per-hop SNR over successful attempts">
          <div className="space-y-4">
            <SummaryTable summaries={summaries} pathFor={pathFor} />
            {firstSummary && firstSummary.hop_stats.length > 0 && summaries.length === 1 && (
              <SnrBarChart label="Median SNR per hop" data={firstSummary.hop_stats.map((h) => ({ label: hopSnrLabel(pathFor(firstSummary, 0), h.index, idx.label), snr: h.median }))} />
            )}
          </div>
        </Section>
      )}

      {!!(r.trace_a?.length || r.trace_b?.length || r.attempts?.length) && (
        <Section title="Attempts">
          <div className="space-y-4">
            {r.trace_a && r.trace_a.length > 0 && <AttemptsTable title="Trace A: companion → repeater → companion" attempts={r.trace_a} />}
            {r.trace_b && r.trace_b.length > 0 && <AttemptsTable title="Trace B: repeater → target → repeater" attempts={r.trace_b} />}
            {r.attempts && r.attempts.length > 0 && <AttemptsTable title="Traces" attempts={r.attempts} />}
          </div>
        </Section>
      )}

      {hasNeighbours && (
        <Section title="Neighbours" subtitle="From the repeater's neighbors CLI before and after discover.neighbors">
          <Neighbours r={r} />
        </Section>
      )}

      {(r.status_before || r.status_after) && (
        <Section title="Repeater status" subtitle="Before → after the test">
          <StatusCompare before={r.status_before} after={r.status_after} delta={r.status_delta} />
        </Section>
      )}

      {cli.length > 0 && (
        <Section title="CLI exchanges">
          <CliExchanges items={cli} />
        </Section>
      )}
    </div>
  )
}
