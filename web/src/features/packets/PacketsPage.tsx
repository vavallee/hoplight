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
import { Badge } from '../../components/Badge'
import { Button } from '../../components/Button'
import { Card } from '../../components/Card'
import { EmptyState } from '../../components/EmptyState'
import { ErrorBox } from '../../components/ErrorBox'
import { Checkbox, Input } from '../../components/Field'
import { PageHeader } from '../../components/PageHeader'
import { RssiPill, SnrPill } from '../../components/SignalPill'
import { LoadingBlock } from '../../components/Spinner'
import { Table, TableContainer, TBody, Td, Th, THead, Tr } from '../../components/Table'
import { Tabs } from '../../components/Tabs'
import { absoluteTime, clockTime } from '../../lib/format'
import { PAYLOAD_TYPES, ROUTE_NAMES, payloadTypeName, splitHops } from '../../lib/nodes'
import { DecodeTool } from './DecodeTool'
import { PacketDrawer } from './PacketDrawer'

type Mode = 'live' | 'history' | 'decode'
const HISTORY_PAGE = 200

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

function routeShort(r: number): string {
  const n = ROUTE_NAMES[r] ?? '?'
  return n.replace('TRANSPORT_', 'T-')
}

function HopsCell({ path, idx }: { path: string; idx: ContactIndex }) {
  const hops = splitHops(path)
  if (hops.length === 0) return <span className="text-xs text-zinc-600">—</span>
  return (
    <span className="inline-flex max-w-64 flex-wrap items-center gap-x-1 font-mono text-[11px]" title={hops.map((h) => `${h} ${idx.label(h) !== h ? `(${idx.label(h)})` : ''}`).join(' → ')}>
      {hops.map((h, i) => {
        const c = idx.resolve(h)
        const amb = !c && idx.matches(h).length > 1
        return (
          <span key={i} className="inline-flex items-center gap-1">
            {i > 0 && <span className="text-zinc-600">›</span>}
            <span className={clsx(c ? 'text-zinc-200' : amb ? 'text-amber-300' : 'text-zinc-500')}>{c ? c.name || h : h}</span>
          </span>
        )
      })}
    </span>
  )
}

function PacketTable({ rows, idx, onOpen, selectedId, label }: { rows: Packet[]; idx: ContactIndex; onOpen: (p: Packet) => void; selectedId?: number; label: string }) {
  return (
    <TableContainer label={label} maxHeight="calc(100dvh - 17rem)" className="min-h-64">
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
            <Th className="hidden md:table-cell">Flags</Th>
          </tr>
        </THead>
        <TBody>
          {rows.map((p) => {
            const tname = payloadTypeName(p.payload_type)
            return (
              <Tr key={`${p.id}-${p.received_at}`} onClick={() => onOpen(p)} selected={p.id === selectedId} aria-label={`${tname} packet ${p.hash}`}>
                <Td className="font-mono whitespace-nowrap text-zinc-400" title={absoluteTime(p.received_at)}>
                  {clockTime(p.received_at)}
                </Td>
                <Td>
                  <Badge tone={TYPE_TONE[tname] ?? 'neutral'}>{tname}</Badge>
                </Td>
                <Td className="font-mono whitespace-nowrap text-zinc-400" title={ROUTE_NAMES[p.route_type]}>
                  {routeShort(p.route_type)}
                </Td>
                <Td>
                  <HopsCell path={p.path} idx={idx} />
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
                  <span className="line-clamp-2 break-words text-zinc-200" title={p.summary}>
                    {p.summary || <span className="text-zinc-600">—</span>}
                  </span>
                </Td>
                <Td className="hidden md:table-cell">
                  <span className="inline-flex gap-1">
                    {p.decrypted && <Badge tone="emerald" title="Decrypted">dec</Badge>}
                    {p.duplicate && <Badge tone="amber" title="Duplicate (heard again via another path)">dup</Badge>}
                  </span>
                </Td>
              </Tr>
            )
          })}
        </TBody>
      </Table>
    </TableContainer>
  )
}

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

function LiveView({ idx, types, hash, hideDup, onOpen, selectedId }: { idx: ContactIndex; types: Set<number>; hash: string; hideDup: boolean; onOpen: (p: Packet) => void; selectedId?: number }) {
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
    return rows.filter((p) => (!types.size || types.has(p.payload_type)) && (!h || p.hash.includes(h)) && (!hideDup || !p.duplicate))
  }, [rows, types, hash, hideDup])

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
          hint={rows.length ? 'Clear the type or hash filter.' : ws.status === 'open' ? 'Packets appear here as the radio hears them. Use History for stored packets.' : 'Live updates are not connected.'}
        />
      ) : (
        <PacketTable rows={filtered} idx={idx} onOpen={onOpen} selectedId={selectedId} label="Live packet feed" />
      )}
    </Card>
  )
}

function HistoryView({ idx, types, hash, hideDup, undecrypted, onOpen, selectedId }: { idx: ContactIndex; types: Set<number>; hash: string; hideDup: boolean; undecrypted: boolean; onOpen: (p: Packet) => void; selectedId?: number }) {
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
    return all.filter((p) => (!h || exactHash || p.hash.includes(h)) && (!hideDup || !p.duplicate))
  }, [q.data, h, exactHash, hideDup])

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
          <PacketTable rows={rows} idx={idx} onOpen={onOpen} selectedId={selectedId} label="Stored packets" />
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
  const [hideDup, setHideDup] = useState(false)
  const [undecrypted, setUndecrypted] = useState(false)
  const [open, setOpen] = useState<Packet | null>(null)

  const setMode = (m: Mode) => {
    const n = new URLSearchParams(params)
    n.set('mode', m)
    setParams(n, { replace: true })
  }

  return (
    <div className="space-y-3">
      <PageHeader title="Packets" subtitle="Every packet the companion radio hears, with path, signal and dissection." />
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
          <div className="relative w-52">
            <Search className="pointer-events-none absolute top-1/2 left-2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" aria-hidden="true" />
            <Input value={hash} onChange={(e) => setHash(e.target.value)} placeholder="Search by hash" aria-label="Search by packet hash" className="pl-7 font-mono text-xs" spellCheck={false} />
          </div>
          <TypeFilter selected={types} onChange={setTypes} />
          <div className="flex items-center gap-4">
            <Checkbox label="Hide duplicates" checked={hideDup} onChange={setHideDup} />
            {mode === 'history' && <Checkbox label="Undecrypted only" checked={undecrypted} onChange={setUndecrypted} />}
          </div>
        </div>
      )}
      {mode === 'live' && <LiveView idx={idx} types={types} hash={hash} hideDup={hideDup} onOpen={setOpen} selectedId={open?.id} />}
      {mode === 'history' && <HistoryView idx={idx} types={types} hash={hash} hideDup={hideDup} undecrypted={undecrypted} onOpen={setOpen} selectedId={open?.id} />}
      {mode === 'decode' && <DecodeTool />}
      <PacketDrawer packet={open} onClose={() => setOpen(null)} />
    </div>
  )
}
