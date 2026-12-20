// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import clsx from 'clsx'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Card } from '../../../../components/Card'
import { EmptyState } from '../../../../components/EmptyState'
import { Segmented } from '../../../../components/Field'
import { absoluteTime, relativeTime } from '../../../../lib/format'
import { GaugeReadout, MarginGauge } from './MarginGauge'
import { SORT_LABEL, sortRows, sparkSeries, type DirectRow, type SortKey } from './model'
import { SnrSparkline } from './SnrSparkline'

const SORTS = (Object.keys(SORT_LABEL) as SortKey[]).map((value) => ({ value, label: SORT_LABEL[value] }))

/** Spreading factor of the newer reading of a row: the limit on the gauge belongs to it. */
const rowSf = (r: DirectRow) => (r.rx.ts !== null && (r.tx.ts === null || r.rx.ts >= r.tx.ts) ? r.rx.sf : r.tx.sf)

function Row({ r, selected, onSelect, now, from, to, radioSf, actions }: { r: DirectRow; selected: boolean; onSelect: (k: string | null) => void; now: number; from: number; to: number; radioSf: number | null; actions: ReactNode }) {
  const spark = sparkSeries(r.samples, from, to, 24, radioSf)
  return (
    <li
      data-neighbour={r.key}
      aria-current={selected ? 'true' : undefined}
      onClick={(e) => {
        // A click on a link, button or control inside the row does what it says; only the row's blank area selects it.
        if ((e.target as HTMLElement).closest('a,button,select,input')) return
        onSelect(selected ? null : r.key)
      }}
      className={clsx(
        'grid cursor-pointer gap-x-4 gap-y-2 rounded-md border p-3 md:grid-cols-[minmax(9rem,12rem)_minmax(17rem,1fr)_7.5rem_4.5rem] md:items-center',
        selected ? 'border-emerald-500/60 bg-emerald-500/5' : 'border-zinc-800 bg-zinc-950/40 hover:border-zinc-700',
      )}
    >
      <div className="min-w-0 space-y-1">
        <div className="flex min-w-0 items-center gap-2 text-sm">
          {/^[0-9a-f]{64}$/i.test(r.key) ? (
            <Link to={`/nodes/${r.key}`} className="min-w-0 truncate font-medium text-zinc-100 hover:text-emerald-400 hover:underline">
              {r.name}
            </Link>
          ) : (
            <span className="min-w-0 truncate font-medium text-zinc-100" title="Only the hash of this neighbour is known">
              {r.name}
            </span>
          )}
        </div>
        <p className="font-mono text-[11px] text-zinc-400">{r.key.slice(0, 8)}</p>
        <div className="flex flex-wrap gap-1 text-[11px] font-medium">
          {r.neverHeard && <span className="rounded bg-red-500/10 px-1.5 py-0.5 text-red-300 ring-1 ring-red-500/30 ring-inset">never heard in this range</span>}
          {r.stale && <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-amber-300 ring-1 ring-amber-500/30 ring-inset">stale</span>}
          {r.oneSided && <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-zinc-200 ring-1 ring-zinc-600 ring-inset">one-sided</span>}
        </div>
      </div>
      <div className={clsx('min-w-0 max-w-md space-y-1', r.stale && '[&_svg]:opacity-60')}>
        <MarginGauge rx={r.rx} tx={r.tx} limitDb={r.limitDb} sf={rowSf(r)} name={r.name} />
        {r.neverHeard ? <p className="text-xs text-zinc-400">No reading from either side in this range.</p> : <GaugeReadout rx={r.rx} tx={r.tx} now={now} />}
      </div>
      <div className="grid grid-cols-[1fr_auto] items-end gap-3 md:contents">
        <div className="min-w-0">
          <p className="text-[11px] text-zinc-400 md:hidden">Margin over the range</p>
          <SnrSparkline points={spark} from={from} to={to} />
        </div>
        <div>
          <p className="text-[11px] text-zinc-400 md:hidden">Replies</p>
          <Replies r={r} />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2 md:col-span-4">
        <button
          type="button"
          aria-pressed={selected}
          aria-label={`Details for ${r.name}`}
          onClick={() => onSelect(selected ? null : r.key)}
          className="rounded-md px-2 py-1 text-xs font-medium text-zinc-200 ring-1 ring-zinc-600 ring-inset hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-emerald-500 aria-pressed:bg-zinc-700"
        >
          {selected ? 'Hide details' : 'Details'}
        </button>
        {actions}
        {r.newest !== null && (
          <span className="ml-auto text-[11px] text-zinc-400">
            newest reading <time dateTime={new Date(r.newest).toISOString()} title={absoluteTime(r.newest)}>{relativeTime(r.newest, now)}</time>
          </span>
        )}
      </div>
    </li>
  )
}

function Replies({ r }: { r: DirectRow }) {
  if (r.sent === 0) return <p className="text-xs text-zinc-400" title="No trace was sent to this neighbour in this range">no traces</p>
  return (
    <p className="font-mono text-sm tabular-nums text-zinc-100" title={`${r.ok} of ${r.sent} traces to this neighbour were answered`}>
      <span>{r.ok}/{r.sent}</span> <span className="text-[11px] text-zinc-400">{Math.round((r.ok / r.sent) * 100)}%</span>
    </p>
  )
}

export interface DirectLaneViewProps {
  rows: DirectRow[]
  sel: string | null
  onSelect: (key: string | null) => void
  sort: SortKey
  onSort: (s: SortKey) => void
  now: number
  from: number
  to: number
  radioSf: number | null
  rowActions: (r: DirectRow) => ReactNode
  /** Range choice, fetch button and the like, shown beside the title. */
  toolbar: ReactNode
  /** One line under the title: which source the rows came from, and when. */
  subtitle?: ReactNode
  /** Text above the rows, e.g. an error. */
  notice?: ReactNode
}

/**
 * Direct links lane: one row per zero-hop neighbour of this repeater with a
 * two-sided margin gauge, sparkline, reply rate and the source and age of each
 * side. Rows are cards on every width, so a phone has nothing to scroll sideways.
 */
export function DirectLaneView(p: DirectLaneViewProps) {
  const rows = sortRows(p.rows, p.sort)
  return (
    <Card title="Direct links" subtitle={p.subtitle ?? 'Every zero-hop neighbour of this repeater: one radio hop, measured in both directions'} actions={p.toolbar}>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-300">
          <span id="direct-sort-label">Sort by</span>
          <Segmented label="Sort by" size="xs" value={p.sort} onChange={p.onSort} options={SORTS} />
        </div>
        {p.notice}
        {rows.length === 0 ? (
          <EmptyState title="No zero-hop neighbour known" hint="Fetch the neighbour table from the repeater, or run a link test or trace to a neighbour." />
        ) : (
          <>
            <p className="hidden text-[11px] text-zinc-400 md:block">
              Gauge: the line is the decode limit; bars to the left are how well the repeater hears the neighbour, to the right how well the neighbour hears the repeater, up to 20 dB each. Dotted ticks mark 3 and 10 dB.
            </p>
            <ul className="space-y-2" aria-label="Direct neighbours">
              {rows.map((r) => (
                <Row key={r.key} r={r} selected={p.sel === r.key} onSelect={p.onSelect} now={p.now} from={p.from} to={p.to} radioSf={p.radioSf} actions={p.rowActions(r)} />
              ))}
            </ul>
          </>
        )}
      </div>
    </Card>
  )
}
