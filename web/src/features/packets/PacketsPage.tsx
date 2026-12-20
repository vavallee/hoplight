// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import clsx from 'clsx'
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { Activity, Pause, Play, Search, Trash2, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import { api } from '../../api/client'
import { useContactIndex, useWsStatus, type ContactIndex } from '../../api/hooks'
import { qk } from '../../api/queryKeys'
import type { Packet, PacketEvent } from '../../api/types'
import { LIVE_FEED_MAX } from '../../api/wsCache'
import { Button } from '../../components/Button'
import { Card } from '../../components/Card'
import { EmptyState } from '../../components/EmptyState'
import { ErrorBox } from '../../components/ErrorBox'
import { Checkbox, Input } from '../../components/Field'
import { PageHeader } from '../../components/PageHeader'
import { LoadingBlock } from '../../components/Spinner'
import { Tabs } from '../../components/Tabs'
import { PAYLOAD_TYPES } from '../../lib/nodes'
import { PACKET_LIMIT_NOTE } from '../../lib/packetLimit'
import { DecodeTool } from './DecodeTool'
import { matchesFilters, NO_FILTERS, type PacketFilters } from './grouping'
import { PacketDrawer } from './PacketDrawer'
import { PacketList } from './PacketList'

type Mode = 'live' | 'history' | 'decode'
const HISTORY_PAGE = 200

function TypeFilter({ selected, onChange }: { selected: Set<number>; onChange: (s: Set<number>) => void }) {
  return (
    <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Filter by packet type">
      {PAYLOAD_TYPES.map((t) => {
        const on = selected.has(t.value)
        return (
          <button
            key={t.value}
            type="button"
            aria-pressed={on}
            onClick={() => {
              const n = new Set(selected)
              if (on) n.delete(t.value)
              else n.add(t.value)
              onChange(n)
            }}
            className={clsx(
              'rounded px-1.5 py-0.5 font-mono text-[11px] ring-1 ring-inset transition-colors',
              on ? 'bg-emerald-600/20 text-emerald-300 ring-emerald-500/40' : 'text-zinc-400 ring-zinc-700 hover:text-zinc-200',
            )}
          >
            {t.name}
          </button>
        )
      })}
      {selected.size > 0 && (
        <button type="button" onClick={() => onChange(new Set())} className="ml-1 inline-flex items-center gap-0.5 text-[11px] text-zinc-400 hover:text-zinc-100">
          <X className="h-3 w-3" /> clear
        </button>
      )}
    </div>
  )
}

function useLiveFeed(): PacketEvent[] {
  const qc = useQueryClient()
  // The live feed is written only by the WebSocket layer. The queryFn returns
  // whatever is already cached so a refetch (e.g. after reconnect) never
  // wipes it.
  const { data } = useQuery({
    queryKey: qk.liveFeed,
    queryFn: () => qc.getQueryData<PacketEvent[]>(qk.liveFeed) ?? [],
    initialData: () => qc.getQueryData<PacketEvent[]>(qk.liveFeed) ?? [],
    staleTime: Infinity,
    gcTime: Infinity,
  })
  return data
}

interface ViewProps {
  idx: ContactIndex
  types: Set<number>
  hash: string
  grouped: boolean
  filters: PacketFilters
  onOpen: (p: Packet) => void
  selectedId?: number
}

function LiveView({ idx, types, hash, grouped, filters, onOpen, selectedId }: ViewProps) {
  const qc = useQueryClient()
  const live = useLiveFeed()
  const ws = useWsStatus()
  const [snapshot, setSnapshot] = useState<PacketEvent[] | null>(null)
  const paused = snapshot !== null
  const rows = paused ? snapshot : live
  // Live packets newer than the newest one in the snapshot.
  const anchorIdx = snapshot && snapshot.length ? live.indexOf(snapshot[0]) : -1
  const buffered = paused ? (anchorIdx >= 0 ? anchorIdx : live.length) : 0
  const filtered = useMemo(() => {
    const h = hash.trim().toUpperCase()
    return rows.filter((p) => (!types.size || types.has(p.payload_type)) && (!h || p.hash.includes(h)) && matchesFilters(p, filters, idx.byKey.get(p.origin ?? '')?.name))
  }, [rows, types, hash, filters, idx])

  return (
    <Card
      flush
      title={
        <span className="inline-flex items-center gap-2">
          Live feed
          <span className={clsx('inline-block h-2 w-2 rounded-full', paused ? 'bg-amber-400' : ws.status === 'open' ? 'animate-pulse bg-emerald-400' : 'bg-zinc-600')} aria-hidden="true" />
        </span>
      }
      subtitle={`${filtered.length} shown · last ${LIVE_FEED_MAX} packets kept in memory${paused ? ` · paused, ${buffered} new` : ''}`}
      actions={
        <>
          <Button
            size="sm"
            variant={paused ? 'primary' : 'secondary'}
            icon={paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
            onClick={() => setSnapshot(paused ? null : live)}
            aria-pressed={paused}
          >
            {paused ? `Resume${buffered ? ` (+${buffered})` : ''}` : 'Pause'}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            icon={<Trash2 className="h-3.5 w-3.5" />}
            onClick={() => {
              qc.setQueryData<PacketEvent[]>(qk.liveFeed, [])
              if (paused) setSnapshot([])
            }}
            disabled={live.length === 0}
          >
            Clear
          </Button>
        </>
      }
    >
      {filtered.length === 0 ? (
        <EmptyState
          icon={<Activity className="h-8 w-8" />}
          title={rows.length ? 'No packets match the filters' : 'Waiting for packets'}
          hint={rows.length ? 'Clear the filters.' : ws.status === 'open' ? 'Packets appear here as the radio hears them. Use History for stored packets.' : 'Live updates are not connected.'}
        />
      ) : (
        <PacketList packets={filtered} grouped={grouped} idx={idx} onOpen={onOpen} selectedId={selectedId} label="Live packet feed" />
      )}
    </Card>
  )
}

function HistoryView({ idx, types, hash, grouped, filters, undecrypted, onOpen, selectedId }: ViewProps & { undecrypted: boolean }) {
  const h = hash.trim().toUpperCase()
  // The API matches the full 16-char hash exactly; shorter input filters the
  // loaded pages client-side.
  const exactHash = /^[0-9A-F]{16}$/.test(h) ? h : undefined
  const typeList = useMemo(() => [...types].sort((a, b) => a - b), [types])
  const filter = { type: typeList.length ? typeList : undefined, hash: exactHash, undecrypted: undecrypted || undefined, limit: HISTORY_PAGE }
  const q = useInfiniteQuery({
    queryKey: qk.packets(filter),
    queryFn: ({ pageParam }) => api.packets({ ...filter, before: pageParam }),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => (last.length === HISTORY_PAGE ? last[last.length - 1].id : undefined),
  })
  const rows = useMemo(() => {
    const all = q.data?.pages.flat() ?? []
    return all.filter((p) => (!h || exactHash || p.hash.includes(h)) && matchesFilters(p, filters, idx.byKey.get(p.origin ?? '')?.name))
  }, [q.data, h, exactHash, filters, idx])

  return (
    <Card
      flush
      title="Stored packets"
      subtitle={`${rows.length} loaded${q.hasNextPage ? ' · more available' : ''}`}
      actions={
        <Button size="sm" onClick={() => void q.refetch()} loading={q.isRefetching && !q.isFetchingNextPage}>
          Refresh
        </Button>
      }
    >
      {q.isLoading ? (
        <LoadingBlock />
      ) : q.error ? (
        <div className="p-4">
          <ErrorBox error={q.error} title="Could not load packets" />
        </div>
      ) : rows.length === 0 ? (
        <EmptyState icon={<Activity className="h-8 w-8" />} title="No stored packets match" hint="Packets older than the retention window are purged." />
      ) : (
        <>
          <PacketList packets={rows} grouped={grouped} idx={idx} onOpen={onOpen} selectedId={selectedId} label="Stored packets" />
          <div className="flex justify-center border-t border-zinc-800 p-2">
            {q.hasNextPage ? (
              <Button size="sm" onClick={() => void q.fetchNextPage()} loading={q.isFetchingNextPage}>
                Load older
              </Button>
            ) : (
              <span className="text-xs text-zinc-500">End of history</span>
            )}
          </div>
        </>
      )}
    </Card>
  )
}

export default function PacketsPage() {
  const [params, setParams] = useSearchParams()
  const mode = (['live', 'history', 'decode'].includes(params.get('mode') ?? '') ? params.get('mode') : 'live') as Mode
  const idx = useContactIndex()
  const [types, setTypes] = useState<Set<number>>(new Set())
  const [hash, setHash] = useState(params.get('hash') ?? '')
  const [grouped, setGrouped] = useState(true)
  const [filters, setFilters] = useState<PacketFilters>(NO_FILTERS)
  const filter = (k: keyof PacketFilters) => (e: { target: { value: string } }) => setFilters((f) => ({ ...f, [k]: e.target.value }))
  const [undecrypted, setUndecrypted] = useState(false)
  const [open, setOpen] = useState<Packet | null>(null)

  const setMode = (m: Mode) => {
    const n = new URLSearchParams(params)
    n.set('mode', m)
    setParams(n, { replace: true })
  }

  return (
    <div className="space-y-3">
      <PageHeader title="Packets" subtitle="Every packet the companion radio reports, with path, signal and dissection." />
      <p className="rounded-md border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-400">{PACKET_LIMIT_NOTE}</p>
      <Tabs
        label="Packet views"
        value={mode}
        onChange={setMode}
        tabs={[
          { id: 'live', label: 'Live' },
          { id: 'history', label: 'History' },
          { id: 'decode', label: 'Decode packet' },
        ]}
      />
      {mode !== 'decode' && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2">
          <div className="relative w-full sm:w-52">
            <Search className="pointer-events-none absolute top-1/2 left-2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" aria-hidden="true" />
            <Input value={hash} onChange={(e) => setHash(e.target.value)} placeholder="Search by hash" aria-label="Search by packet hash" className="pl-7 font-mono text-xs" spellCheck={false} />
          </div>
          <TypeFilter selected={types} onChange={setTypes} />
          <div className="flex items-center gap-4">
            <Checkbox label="Group copies" checked={grouped} onChange={setGrouped} />
            {mode === 'history' && <Checkbox label="Undecrypted only" checked={undecrypted} onChange={setUndecrypted} />}
          </div>
          <div className="grid w-full grid-cols-3 gap-2 sm:flex sm:w-auto">
            <Input value={filters.node} onChange={filter('node')} placeholder="Through node" aria-label="Filter by node on the path" className="col-span-3 text-xs sm:w-40" />
            <Input value={filters.minHops} onChange={filter('minHops')} placeholder="Min hops" aria-label="Minimum hops" inputMode="numeric" className="text-xs sm:w-24" />
            <Input value={filters.maxHops} onChange={filter('maxHops')} placeholder="Max hops" aria-label="Maximum hops" inputMode="numeric" className="text-xs sm:w-24" />
            <Input value={filters.minSnr} onChange={filter('minSnr')} placeholder="Min SNR" aria-label="Minimum signal-to-noise ratio" inputMode="decimal" className="text-xs sm:w-24" />
          </div>
        </div>
      )}
      {mode === 'live' && <LiveView idx={idx} types={types} hash={hash} grouped={grouped} filters={filters} onOpen={setOpen} selectedId={open?.id} />}
      {mode === 'history' && <HistoryView idx={idx} types={types} hash={hash} grouped={grouped} filters={filters} undecrypted={undecrypted} onOpen={setOpen} selectedId={open?.id} />}
      {mode === 'decode' && <DecodeTool />}
      <PacketDrawer packet={open} onClose={() => setOpen(null)} />
    </div>
  )
}
