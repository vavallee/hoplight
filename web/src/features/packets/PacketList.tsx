// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import clsx from 'clsx'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { Fragment, useMemo, useState } from 'react'
import type { ContactIndex } from '../../api/hooks'
import type { Packet } from '../../api/types'
import { Badge } from '../../components/Badge'
import { RssiPill, SnrPill } from '../../components/SignalPill'
import { Table, TableContainer, TBody, Td, Th, THead, Tr } from '../../components/Table'
import { absoluteTime, clockTime } from '../../lib/format'
import { ROUTE_NAMES, payloadTypeName } from '../../lib/nodes'
import { hopLabel, isUncertain } from '../../lib/paths'
import { groupByHash } from './grouping'

const TYPE_TONE: Record<string, 'emerald' | 'sky' | 'violet' | 'amber' | 'red' | 'neutral'> = {
  ADVERT: 'emerald',
  TXT_MSG: 'sky',
  GRP_TXT: 'violet',
  GRP_DATA: 'violet',
  ACK: 'neutral',
  PATH: 'amber',
  TRACE: 'amber',
  REQ: 'sky',
  RESPONSE: 'sky',
  ANON_REQ: 'sky',
  CONTROL: 'amber',
  UNPARSEABLE: 'red',
}

const routeShort = (r: number) => (ROUTE_NAMES[r] ?? '?').replace('TRANSPORT_', 'T-')

function Hops({ p }: { p: Packet }) {
  const hops = p.resolved ?? []
  if (hops.length === 0) return <span className="text-xs text-zinc-600">—</span>
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1 font-mono text-[11px]">
      {hops.map((h, i) => (
        <span key={i} className="inline-flex items-center gap-1">
          {i > 0 && <span className="text-zinc-600">›</span>}
          <span className={isUncertain(h) ? 'text-amber-300' : 'text-zinc-200'}>{hopLabel(h)}</span>
        </span>
      ))}
    </span>
  )
}

interface Row {
  p: Packet
  /** Copies of the same packet; set on a group's first row. */
  copies?: number
  child?: boolean
}

function CopiesButton({ n, open, onClick }: { n: number; open: boolean; onClick: () => void }) {
  const Icon = open ? ChevronDown : ChevronRight
  return (
    <button
      type="button"
      aria-expanded={open}
      aria-label={`${n} copies`}
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      onKeyDown={(e) => e.stopPropagation()}
      className="inline-flex items-center rounded px-1 py-0.5 font-mono text-[11px] text-emerald-300 ring-1 ring-emerald-700/60 hover:bg-emerald-900/40"
    >
      <Icon className="h-3 w-3" />×{n}
    </button>
  )
}

/** Packets as a table, or as stacked entries on narrow screens. When grouped,
 * copies of one packet fold under the first one heard. */
export function PacketList({ packets, grouped, idx, onOpen, selectedId, label }: { packets: Packet[]; grouped: boolean; idx: ContactIndex; onOpen: (p: Packet) => void; selectedId?: number; label: string }) {
  const [open, setOpen] = useState<Set<string>>(new Set())
  const toggle = (hash: string) =>
    setOpen((s) => {
      const n = new Set(s)
      if (!n.delete(hash)) n.add(hash)
      return n
    })
  const rows = useMemo<Row[]>(() => {
    if (!grouped) return packets.map((p) => ({ p }))
    return groupByHash(packets).flatMap((g) => {
      const head: Row = { p: g.first, copies: g.copies.length }
      if (!open.has(g.hash)) return [head]
      return [head, ...[...g.copies].reverse().filter((p) => p !== g.first).map((p) => ({ p, child: true }))]
    })
  }, [packets, grouped, open])
  const origin = (p: Packet) => (p.origin ? idx.byKey.get(p.origin)?.name : '')

  return (
    <>
      <ul className="divide-y divide-zinc-800 md:hidden" aria-label={label}>
        {rows.map(({ p, copies, child }) => {
          const tname = payloadTypeName(p.payload_type)
          return (
            <li key={`${p.id}-${p.received_at}`} className={clsx('space-y-1 px-3 py-2', child && 'bg-zinc-950/60 pl-6', p.id === selectedId && 'bg-emerald-950/40')}>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => onOpen(p)} className="flex min-w-0 flex-1 items-center gap-2 text-left" aria-label={`${tname} packet ${p.hash}`}>
                  <Badge tone={TYPE_TONE[tname] ?? 'neutral'}>{tname}</Badge>
                  <span className="font-mono text-[11px] text-zinc-500">{clockTime(p.received_at)}</span>
                  <span className="ml-auto">
                    <SnrPill snr={p.snr} />
                  </span>
                </button>
                {copies && copies > 1 ? <CopiesButton n={copies} open={open.has(p.hash)} onClick={() => toggle(p.hash)} /> : null}
              </div>
              {p.summary && <p className="text-xs [overflow-wrap:anywhere] text-zinc-200">{p.summary}</p>}
              {(p.resolved?.length ?? 0) > 0 && (
                <p>
                  <Hops p={p} />
                </p>
              )}
            </li>
          )
        })}
      </ul>
      <TableContainer label={label} maxHeight="calc(100dvh - 17rem)" className="hidden min-h-64 md:block">
        <Table className="text-xs">
          <THead>
            <tr>
              <Th>Time</Th>
              <Th>Type</Th>
              <Th>Route</Th>
              <Th>Hops</Th>
              <Th>SNR / RSSI</Th>
              <Th className="hidden lg:table-cell">Hash</Th>
              <Th>Summary</Th>
              <Th>{grouped ? 'Copies' : 'Flags'}</Th>
            </tr>
          </THead>
          <TBody>
            {rows.map(({ p, copies, child }) => {
              const tname = payloadTypeName(p.payload_type)
              return (
                <Fragment key={`${p.id}-${p.received_at}`}>
                  <Tr onClick={() => onOpen(p)} selected={p.id === selectedId} className={child ? 'bg-zinc-950/60' : undefined} aria-label={`${tname} packet ${p.hash}`}>
                    <Td className={clsx('font-mono whitespace-nowrap text-zinc-400', child && 'pl-6')} title={absoluteTime(p.received_at)}>
                      {clockTime(p.received_at)}
                    </Td>
                    <Td>
                      <Badge tone={TYPE_TONE[tname] ?? 'neutral'}>{tname}</Badge>
                    </Td>
                    <Td className="font-mono whitespace-nowrap text-zinc-400" title={ROUTE_NAMES[p.route_type]}>
                      {routeShort(p.route_type)}
                    </Td>
                    <Td className="max-w-80">
                      <Hops p={p} />
                    </Td>
                    <Td className="whitespace-nowrap">
                      <span className="inline-flex gap-1">
                        <SnrPill snr={p.snr} />
                        <span className="hidden xl:inline">
                          <RssiPill rssi={p.rssi} />
                        </span>
                      </span>
                    </Td>
                    <Td className="hidden font-mono text-zinc-400 lg:table-cell">{p.hash}</Td>
                    <Td className="max-w-md">
                      <span className="line-clamp-2 text-zinc-200 [overflow-wrap:anywhere]" title={p.summary}>
                        {origin(p) && !p.summary ? origin(p) : p.summary || <span className="text-zinc-600">—</span>}
                      </span>
                    </Td>
                    <Td className="whitespace-nowrap">
                      {grouped ? (
                        copies && copies > 1 ? (
                          <CopiesButton n={copies} open={open.has(p.hash)} onClick={() => toggle(p.hash)} />
                        ) : null
                      ) : (
                        <span className="inline-flex gap-1">
                          {p.decrypted && <Badge tone="emerald" title="Decrypted">dec</Badge>}
                          {p.duplicate && <Badge tone="amber" title="Duplicate (heard again via another path)">dup</Badge>}
                        </span>
                      )}
                    </Td>
                  </Tr>
                </Fragment>
              )
            })}
          </TBody>
        </Table>
      </TableContainer>
    </>
  )
}
