// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import clsx from 'clsx'
import { Plus, RefreshCw, Search, Users } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { useAllContacts } from '../../api/hooks'
import type { Contact } from '../../api/types'
import { Gate } from '../../auth/Gate'
import { Badge, NodeTypeBadge } from '../../components/Badge'
import { Button } from '../../components/Button'
import { Card } from '../../components/Card'
import { KeyPrefix } from '../../components/CopyText'
import { EmptyState } from '../../components/EmptyState'
import { ErrorBox } from '../../components/ErrorBox'
import { Checkbox, Input, Segmented, Select } from '../../components/Field'
import { PageHeader } from '../../components/PageHeader'
import { RelativeTime, useNow } from '../../components/RelativeTime'
import { SnrPill, RssiPill } from '../../components/SignalPill'
import { LoadingBlock } from '../../components/Spinner'
import { compareValues, nextSort, SortTh, Table, TableContainer, TBody, Td, Th, THead, Tr, type SortDir } from '../../components/Table'
import { windowToMs } from '../../lib/format'
import { NODE_TYPES } from '../../lib/nodes'
import { AddContactModal } from './AddContactModal'
import { FavoriteToggle } from './FavoriteToggle'
import { SEEN_WINDOWS } from './nodeUtils'

type SortKey = 'name' | 'type' | 'key' | 'last_seen' | 'hops' | 'snr' | 'rssi' | 'on_radio' | 'favorite'

const RENDER_STEP = 300

function sortValue(c: Contact, k: SortKey): unknown {
  switch (k) {
    case 'name':
      return c.name || null
    case 'type':
      return c.type
    case 'key':
      return c.public_key
    case 'last_seen':
      return c.last_seen || null
    case 'hops':
      return c.last_hops
    case 'snr':
      return c.last_snr
    case 'rssi':
      return c.last_rssi
    case 'on_radio':
      return c.on_radio
    case 'favorite':
      return c.favorite
  }
}

export default function NodesPage() {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const now = useNow()
  const { data, isLoading, error, refetch, isFetching } = useAllContacts()
  const [addOpen, setAddOpen] = useState(false)
  const [limit, setLimit] = useState(RENDER_STEP)
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir }>({ key: 'last_seen', dir: 'desc' })

  // Filters live in the URL so a filtered view can be shared/bookmarked.
  const q = params.get('q') ?? ''
  const type = Number(params.get('type') ?? 0)
  const seen = params.get('seen') ?? ''
  const onRadio = params.get('on_radio') === '1'
  const favs = params.get('fav') === '1'
  const setParam = (k: string, v: string) => {
    const next = new URLSearchParams(params)
    if (v) next.set(k, v)
    else next.delete(k)
    setParams(next, { replace: true })
    setLimit(RENDER_STEP)
  }

  const rows = useMemo(() => {
    const list = data ?? []
    const needle = q.trim().toLowerCase()
    const minSeen = seen ? (now - windowToMs(seen)) / 1000 : 0
    const filtered = list.filter((c) => {
      if (type && c.type !== type) return false
      if (onRadio && !c.on_radio) return false
      if (favs && !c.favorite) return false
      if (minSeen && c.last_seen < minSeen) return false
      if (needle && !c.name.toLowerCase().includes(needle) && !c.public_key.startsWith(needle)) return false
      return true
    })
    const dir = sort.dir === 'asc' ? 1 : -1
    return filtered.sort((a, b) => {
      const av = sortValue(a, sort.key)
      const bv = sortValue(b, sort.key)
      // Nulls always last regardless of direction.
      if (av === null || av === undefined) return bv === null || bv === undefined ? 0 : 1
      if (bv === null || bv === undefined) return -1
      return compareValues(av, bv) * dir
    })
  }, [data, q, type, seen, onRadio, favs, sort, now])

  const counts = useMemo(() => {
    const out: Record<number, number> = {}
    for (const c of data ?? []) out[c.type] = (out[c.type] ?? 0) + 1
    return out
  }, [data])

  const onSort = (k: SortKey) => setSort((s) => nextSort(s, k, k === 'name' || k === 'key' || k === 'type' || k === 'hops' ? 'asc' : 'desc'))
  const sortProps = { sort, onSort }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Nodes"
        subtitle={data ? `${data.length} known nodes · ${rows.length} shown` : 'Every node heard on the mesh or stored on the radio'}
        actions={
          <>
            <Button size="sm" icon={<RefreshCw className={clsx('h-3.5 w-3.5', isFetching && 'animate-spin')} />} onClick={() => void refetch()}>
              Refresh
            </Button>
            <Gate perm="messages:send" mode="disable">
              <Button size="sm" variant="primary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setAddOpen(true)}>
                Add contact
              </Button>
            </Gate>
          </>
        }
      />

      <Card flush>
        <div className="flex flex-wrap items-center gap-3 border-b border-zinc-800 px-3 py-2">
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute top-2 left-2 h-4 w-4 text-zinc-500" aria-hidden="true" />
            <Input value={q} onChange={(e) => setParam('q', e.target.value)} placeholder="Search name or key prefix" aria-label="Search nodes" className="pl-8" />
          </div>
          <Segmented
            label="Node type"
            value={type}
            onChange={(v) => setParam('type', v ? String(v) : '')}
            options={[
              { value: 0, label: `All ${data?.length ?? ''}` },
              ...NODE_TYPES.map((t) => ({ value: t.value, label: `${t.label} ${counts[t.value] ?? 0}` })),
            ]}
          />
          <Select value={seen} onChange={(e) => setParam('seen', e.target.value)} aria-label="Heard within" className="w-auto">
            {SEEN_WINDOWS.map((w) => (
              <option key={w.value} value={w.value}>
                {w.label}
              </option>
            ))}
          </Select>
          <Checkbox label="On radio" checked={onRadio} onChange={(v) => setParam('on_radio', v ? '1' : '')} />
          <Checkbox label="Favourites" checked={favs} onChange={(v) => setParam('fav', v ? '1' : '')} />
        </div>

        {isLoading ? (
          <LoadingBlock label="Loading nodes…" />
        ) : error ? (
          <div className="p-4">
            <ErrorBox error={error} title="Could not load nodes" />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            icon={<Users className="h-8 w-8" />}
            title={data?.length ? 'No nodes match these filters' : 'No nodes yet'}
            hint={data?.length ? 'Clear the search or widen the time window.' : 'Nodes appear here as their adverts are heard.'}
          />
        ) : (
          <TableContainer maxHeight="calc(100dvh - 15rem)" label="Nodes table">
            <Table>
              <THead>
                <tr>
                  <Th className="w-8">
                    <span className="sr-only">Favourite</span>
                  </Th>
                  <SortTh sortKey="name" {...sortProps}>
                    Name
                  </SortTh>
                  <SortTh sortKey="type" {...sortProps}>
                    Type
                  </SortTh>
                  <SortTh sortKey="key" {...sortProps} className="hidden md:table-cell">
                    Key
                  </SortTh>
                  <SortTh sortKey="last_seen" {...sortProps}>
                    Last heard
                  </SortTh>
                  <SortTh sortKey="hops" {...sortProps} className="text-right">
                    Hops
                  </SortTh>
                  <SortTh sortKey="snr" {...sortProps}>
                    SNR
                  </SortTh>
                  <SortTh sortKey="rssi" {...sortProps} className="hidden lg:table-cell">
                    RSSI
                  </SortTh>
                  <SortTh sortKey="on_radio" {...sortProps} className="hidden sm:table-cell">
                    Radio
                  </SortTh>
                </tr>
              </THead>
              <TBody>
                {rows.slice(0, limit).map((c) => (
                  <Tr key={c.public_key} onClick={() => navigate(`/nodes/${c.public_key}`)} aria-label={`Open ${c.name || c.public_key.slice(0, 12)}`}>
                    <Td className="w-8 px-1">
                      <FavoriteToggle contact={c} />
                    </Td>
                    <Td className="max-w-64">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className={clsx('truncate font-medium', c.blocked ? 'text-zinc-500 line-through' : 'text-zinc-100')}>{c.name || '(unnamed)'}</span>
                        {c.blocked && <Badge tone="red">blocked</Badge>}
                      </span>
                    </Td>
                    <Td>
                      <NodeTypeBadge type={c.type} />
                    </Td>
                    <Td className="hidden md:table-cell">
                      <KeyPrefix value={c.public_key} chars={8} />
                    </Td>
                    <Td className="text-xs whitespace-nowrap text-zinc-300">
                      <RelativeTime secs={c.last_seen} />
                    </Td>
                    <Td className="text-right font-mono text-xs tabular-nums">{c.last_hops ?? '—'}</Td>
                    <Td>
                      <SnrPill snr={c.last_snr} />
                    </Td>
                    <Td className="hidden lg:table-cell">
                      <RssiPill rssi={c.last_rssi} />
                    </Td>
                    <Td className="hidden sm:table-cell">
                      {c.on_radio ? <Badge tone="emerald">on radio</Badge> : <span className="text-xs text-zinc-500">db only</span>}
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
            {rows.length > limit && (
              <div className="flex justify-center p-3">
                <Button size="sm" onClick={() => setLimit((l) => l + RENDER_STEP)}>
                  Show {Math.min(RENDER_STEP, rows.length - limit)} more ({rows.length - limit} hidden)
                </Button>
              </div>
            )}
          </TableContainer>
        )}
      </Card>
      <AddContactModal open={addOpen} onClose={() => setAddOpen(false)} />
    </div>
  )
}
