// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Radar, Waypoints } from 'lucide-react'
import { useMemo, useState } from 'react'
import { api } from '../../../../api/client'
import { useContactIndex, useRadio } from '../../../../api/hooks'
import { qk } from '../../../../api/queryKeys'
import type { Contact } from '../../../../api/types'
import { Gate } from '../../../../auth/Gate'
import { Button } from '../../../../components/Button'
import { Card } from '../../../../components/Card'
import { ErrorBox } from '../../../../components/ErrorBox'
import { Segmented } from '../../../../components/Field'
import { useNow } from '../../../../components/RelativeTime'
import { useToast } from '../../../../components/Toast'
import { useUnits } from '../../../../lib/units'
import { RepeaterPerformance } from '../../repeater/RepeaterPerformance'
import { requestKey } from '../useInFlight'
import { useMediaQuery } from '../useMediaQuery'
import { useWorkbenchState } from '../useWorkbenchState'
import { DirectLaneView } from './DirectLane'
import { buildDirectRows, selfMargins, type DirectRow, type SortKey } from './model'
import { NeighbourDrawer } from './NeighbourDrawer'
import { PolarPanelView } from './PolarPanel'
import { TopologyPanelView } from './TopologyPanel'
import { polarMarks, topologyModel } from './topology'

const H = 3_600_000
/** A reading older than this is "stale": the neighbour table is fetched on request and traces only when someone runs one. */
const STALE_MS = 6 * H

type Range = '24' | '168' | '720'
const RANGES: { value: Range; label: string }[] = [
  { value: '24', label: '24 h' },
  { value: '168', label: '7 d' },
  { value: '720', label: '30 d' },
]

/**
 * The Links view of the workbench: the Direct lane (one row per zero-hop
 * neighbour), the detail drawer of the selected neighbour, the ringed and
 * bearing views around this repeater, then the repeater's own performance charts.
 */
export function DirectView({ contact }: { contact: Contact }) {
  const key = contact.public_key
  const qc = useQueryClient()
  const toast = useToast()
  const idx = useContactIndex()
  const [units] = useUnits()
  const radio = useRadio()
  const { state, set } = useWorkbenchState()
  const [range, setRange] = useState<Range>('168')
  const [sort, setSort] = useState<SortKey>('weakest')
  const [panel, setPanel] = useState<'ring' | 'polar'>('ring')
  const wide = useMediaQuery('(min-width: 1280px)')
  const twoPanels = useMediaQuery('(min-width: 1024px)')
  const tickNow = useNow()

  const sinceH = state.from !== null ? Math.max(1, Math.ceil((Date.now() - state.from) / H)) : Number(range)
  const since = `${sinceH}h`
  const links = useQuery({ queryKey: qk.contactLinks(key, since), queryFn: () => api.contactLinks(key, since), refetchInterval: 60_000 })
  const stored = useQuery({ queryKey: qk.storedNeighbours(key), queryFn: () => api.storedNeighbours(key) })
  const reach = useQuery({ queryKey: qk.contactReachability(key), queryFn: () => api.contactReachability(key), refetchInterval: 60_000 })
  const tx = useQuery({ queryKey: qk.radioTx, queryFn: api.radioTx, refetchInterval: 15_000 })

  const now = Math.max(tickNow, links.dataUpdatedAt)
  const to = state.to ?? now
  const from = state.from ?? to - sinceH * H
  const radioSf = radio.data?.state.self?.sf ?? null

  const rows = useMemo(
    () =>
      buildDirectRows({
        samples: links.data ?? [],
        stored: stored.data ?? [],
        resolveKey: (p) => idx.resolve(p)?.public_key.toLowerCase() ?? p,
        nameOf: (k) => idx.byKey.get(k)?.name || idx.resolve(k)?.name || k.slice(0, 8),
        radioSf,
        from,
        to,
        now,
        staleMs: STALE_MS,
      }),
    [links.data, stored.data, idx, radioSf, from, to, now],
  )

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['contacts', 'links', key] })
    void qc.invalidateQueries({ queryKey: qk.contactReachability(key) })
    void qc.invalidateQueries({ queryKey: qk.traces })
    void qc.invalidateQueries({ queryKey: qk.diagPolicy })
  }
  const fetchN = useMutation({
    mutationKey: requestKey(key, 'neighbour fetch'),
    mutationFn: () => api.fetchNeighbours(key),
    onSuccess: (ns) => {
      qc.setQueryData(qk.storedNeighbours(key), ns)
      void qc.invalidateQueries({ queryKey: qk.networkNeighbours })
      void qc.invalidateQueries({ queryKey: qk.topologyAll })
      refresh()
    },
    onError: (e) => {
      toast.error('Neighbour fetch failed', e)
      refresh()
    },
  })
  const hs = Math.max(1, reach.data?.hash_size ?? 1)
  const trace = useMutation({
    mutationKey: requestKey(key, 'trace'),
    mutationFn: (r: DirectRow) => {
      const self = key.slice(0, hs * 2)
      const peer = r.key.slice(0, hs * 2)
      return api.trace({ hops: [self, peer, self], hash_size: hs, target: r.key, via: [] })
    },
    onSuccess: (res, r) => {
      if (res.ok) toast.success(`Trace to ${r.name} returned`, `${res.snrs?.length ?? 0} legs measured in ${res.duration_ms} ms`)
      else toast.error(`Trace to ${r.name} did not return`, res.error ?? 'No reply')
      refresh()
    },
    onError: (e, r) => {
      toast.error(`Trace to ${r.name} failed`, e)
      refresh()
    },
  })
  const busy = tx.data?.busy === true
  const traceReason = busy ? `Transmit queue is full; a trace made now would wait about ${Math.ceil((tx.data?.estimated_wait_ms ?? 0) / 1000)} s and is refused. Try again shortly.` : null

  const sel = state.sel ? (rows.find((r) => r.key === state.sel || r.key.startsWith(state.sel!) || state.sel!.startsWith(r.key)) ?? null) : null
  const rowActions = (r: DirectRow) => (
    <Gate perm="network:diagnose" mode="disable">
      <Button size="xs" icon={<Waypoints className="h-3.5 w-3.5" />} loading={trace.isPending && trace.variables?.key === r.key} disabled={busy || /^[0-9a-f]{2}/i.test(r.key) === false} title={traceReason ?? `Send one trace repeater > ${r.name} > repeater`} onClick={() => trace.mutate(r)}>
        Trace
      </Button>
    </Gate>
  )

  const reachData = reach.data
  const self = radio.data?.state.self
  const topo = useMemo(
    () =>
      topologyModel({
        repeater: key,
        repeaterLabel: contact.name || key.slice(0, 8),
        rows,
        route: reachData?.route ?? 'unknown',
        path: reachData?.path ?? [],
        selfLabel: self?.name || 'My radio',
        selfKey: self?.public_key ?? null,
        selfMargins: selfMargins(links.data ?? [], radioSf),
      }),
    [key, contact.name, rows, reachData, self, links.data, radioSf],
  )
  const posOf = (k: string) => {
    const c = k === key ? contact : idx.byKey.get(k)
    return c && c.lat !== null && c.lon !== null && !(c.lat === 0 && c.lon === 0) ? { lat: c.lat, lon: c.lon } : null
  }
  const polar = useMemo(() => polarMarks(rows, key, posOf, sel?.key ?? null), [rows, key, sel, idx, contact]) // eslint-disable-line react-hooks/exhaustive-deps
  const nameOf = (k: string) => rows.find((r) => r.key === k)?.name ?? k.slice(0, 8)

  const toolbar = (
    <div className="flex flex-wrap items-center gap-2">
      {state.from === null && <Segmented label="Range" size="xs" value={range} onChange={setRange} options={RANGES} />}
      <Gate perm="network:diagnose" mode="disable">
        <Button size="sm" icon={<Radar className="h-3.5 w-3.5" />} loading={fetchN.isPending} onClick={() => fetchN.mutate()} title="Ask the repeater for its neighbour table (needs a login on most firmware)">
          Fetch neighbours
        </Button>
      </Gate>
    </div>
  )
  const newestStored = (stored.data ?? []).reduce((m, n) => Math.max(m, n.ts), 0)
  const drawer = sel && (
    <NeighbourDrawer
      row={sel}
      radioSf={radioSf}
      now={now}
      from={from}
      to={to}
      onClose={() => set({ sel: null })}
      actions={rowActions(sel)}
    />
  )
  const sheet = !wide && drawer
  return (
    <div className="space-y-4">
      <div className={wide && sel ? 'grid grid-cols-[minmax(0,1fr)_26rem] items-start gap-4' : 'space-y-4'}>
        <div className="min-w-0 space-y-4">
          <DirectLaneView
            rows={rows}
            sel={sel?.key ?? null}
            onSelect={(k) => set({ sel: k })}
            sort={sort}
            onSort={setSort}
            now={now}
            from={from}
            to={to}
            radioSf={radioSf}
            rowActions={rowActions}
            toolbar={toolbar}
            subtitle={newestStored ? `Neighbour table fetched ${new Date(newestStored).toLocaleString()}; trace readings as they were run` : undefined}
            notice={
              <>
                <ErrorBox error={links.error ?? stored.error ?? fetchN.error} title="Neighbour data request failed" />
                {fetchN.isPending && <p className="text-xs text-zinc-300">Fetching the neighbour table page by page; this can take a while on busy repeaters…</p>}
              </>
            }
          />
          <Card
            title="Around this repeater"
            subtitle="Ring 1 is the direct neighbours; the line shows the weaker direction. The bearing view shows which direction is weak."
            actions={!twoPanels ? <Segmented label="Panel" size="xs" value={panel} onChange={setPanel} options={[{ value: 'ring', label: 'Rings' }, { value: 'polar', label: 'Bearing' }]} /> : undefined}
          >
            <div className={twoPanels ? 'grid gap-6 lg:grid-cols-2' : ''}>
              {(twoPanels || panel === 'ring') && (
                <section aria-label="Rings around this repeater" className="min-w-0">
                  <h4 className="mb-2 text-xs font-medium text-zinc-200">Rings</h4>
                  <TopologyPanelView model={topo} sel={sel?.key ?? null} onSelect={(id) => set({ sel: id })} />
                </section>
              )}
              {(twoPanels || panel === 'polar') && (
                <section aria-label="Bearing and distance from this repeater" className="min-w-0">
                  <h4 className="mb-2 text-xs font-medium text-zinc-200">Bearing and distance</h4>
                  <PolarPanelView marks={polar.marks} unplaced={polar.unplaced.map(nameOf)} noOrigin={polar.noOrigin} onSelect={(id) => set({ sel: id })} units={units} />
                </section>
              )}
            </div>
          </Card>
        </div>
        {wide && drawer && <div className="sticky top-2 max-h-[calc(100vh-1rem)] overflow-y-auto">{drawer}</div>}
      </div>
      {sheet && (
        <div className="fixed inset-x-0 bottom-0 z-40 max-h-[80vh] overflow-y-auto rounded-t-xl border-t border-zinc-600 bg-zinc-900 shadow-2xl">{sheet}</div>
      )}
      <RepeaterPerformance contact={contact} />
    </div>
  )
}
