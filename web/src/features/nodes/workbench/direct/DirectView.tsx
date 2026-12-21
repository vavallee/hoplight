// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useQuery, useQueryClient } from '@tanstack/react-query'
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
import { useRequest, RequestPhase } from '../manage/useRequest'
import { AsOfBadge } from '../page/AsOfBadge'
import { syncIdFor } from '../page/crosshair'
import { rowsAsOf } from '../page/stateAt'
import { useTimeline } from '../page/useTimeline'
import { useMediaQuery } from '../useMediaQuery'
import { useWorkbenchState } from '../useWorkbenchState'
import { DirectLaneView } from './DirectLane'
import { buildDirectRows, selfMargins, type DirectRow } from './model'
import { NeighbourDrawer } from './NeighbourDrawer'
import { useDirectSort } from './useDirectSort'
import { PolarPanelView } from './PolarPanel'
import { TopologyPanelView } from './TopologyPanel'
import { polarMarks, topologyModel } from './topology'
import { traceHashSize } from '../traceHash'

const H = 3_600_000
/** A reading older than this is "stale": the neighbour table is fetched on request and traces only when someone runs one. */
const STALE_MS = 6 * H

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
  const tl = useTimeline(key)
  const asOf = tl.asOf
  const { sort, setSort } = useDirectSort()
  const [panel, setPanel] = useState<'ring' | 'polar'>('ring')
  const wide = useMediaQuery('(min-width: 1280px)')
  const twoPanels = useMediaQuery('(min-width: 1024px)')
  const tickNow = useNow()

  // The page's one range (URL: range, from, to). Fetch back to its start; the rows are cut at its end.
  const since = `${tl.sinceHours}h`
  const links = useQuery({ queryKey: qk.contactLinks(key, since), queryFn: () => api.contactLinks(key, since), refetchInterval: 60_000 })
  const stored = useQuery({ queryKey: qk.storedNeighbours(key), queryFn: () => api.storedNeighbours(key) })
  const reach = useQuery({ queryKey: qk.contactReachability(key), queryFn: () => api.contactReachability(key), refetchInterval: 60_000 })
  const tx = useQuery({ queryKey: qk.radioTx, queryFn: api.radioTx, refetchInterval: 15_000 })

  // At the playhead, "now" is the playhead: readings after it do not exist yet and ages are measured from it.
  const now = asOf ?? Math.max(tickNow, links.dataUpdatedAt)
  const from = tl.range.from
  const to = asOf ?? (tl.range.live ? Math.max(tl.range.to, now) : tl.range.to)
  const radioSf = radio.data?.state.self?.sf ?? null

  const rows = useMemo(() => {
    const base = {
      samples: links.data ?? [],
      stored: stored.data ?? [],
      resolveKey: (p: string) => idx.resolve(p)?.public_key.toLowerCase() ?? p,
      nameOf: (k: string) => idx.byKey.get(k)?.name || idx.resolve(k)?.name || k.slice(0, 8),
      radioSf,
      staleMs: STALE_MS,
    }
    return asOf !== null ? rowsAsOf(base, from, asOf) : buildDirectRows({ ...base, from, to, now })
  }, [links.data, stored.data, idx, radioSf, from, to, now, asOf])

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['contacts', 'links', key] })
    void qc.invalidateQueries({ queryKey: qk.contactReachability(key) })
    void qc.invalidateQueries({ queryKey: qk.traces })
    void qc.invalidateQueries({ queryKey: qk.diagPolicy })
  }
  const fetchN = useRequest(contact, 'neighbour fetch', () => api.fetchNeighbours(key), {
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
  const hs = traceHashSize(reach.data?.hash_size ?? 1)
  const trace = useRequest(
    contact,
    'trace',
    (r: DirectRow) => {
      const self = key.slice(0, hs * 2)
      const peer = r.key.slice(0, hs * 2)
      return api.trace({ hops: [self, peer, self], hash_size: hs, target: r.key, via: [] })
    },
    {
    login: false,
    onSuccess: (res, r) => {
      if (res.ok) toast.success(`Trace to ${r.name} returned`, `${res.snrs?.length ?? 0} legs measured in ${res.duration_ms} ms`)
      else toast.error(`Trace to ${r.name} did not return`, res.error ?? 'No reply')
      refresh()
    },
    onError: (e, r) => {
      toast.error(`Trace to ${r.name} failed`, e)
      refresh()
    },
    },
  )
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
        route: asOf !== null ? (tl.routeThen?.route ?? 'unknown') : (reachData?.route ?? 'unknown'),
        path: asOf !== null ? (tl.routeThen?.path ?? []) : (reachData?.path ?? []),
        selfLabel: self?.name || 'My radio',
        selfKey: self?.public_key ?? null,
        selfMargins: selfMargins(links.data ?? [], radioSf),
      }),
    [key, contact.name, rows, reachData, self, links.data, radioSf, asOf, tl.routeThen],
  )
  const posOf = (k: string) => {
    const c = k === key ? contact : idx.byKey.get(k)
    return c && c.lat !== null && c.lon !== null && !(c.lat === 0 && c.lon === 0) ? { lat: c.lat, lon: c.lon } : null
  }
  const polar = useMemo(() => polarMarks(rows, key, posOf, sel?.key ?? null), [rows, key, sel, idx, contact]) // eslint-disable-line react-hooks/exhaustive-deps
  const nameOf = (k: string) => rows.find((r) => r.key === k)?.name ?? k.slice(0, 8)

  const toolbar = (
    <div className="flex flex-wrap items-center gap-2">
      <AsOfBadge asOf={asOf} onBack={() => tl.setAsOf(null)} />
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
      self={contact.name || key.slice(0, 8)}
      radioSf={radioSf}
      now={now}
      from={from}
      to={to}
      onClose={() => set({ sel: null })}
      actions={rowActions(sel)}
      syncId={syncIdFor(key)}
      onBrush={tl.brush}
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
            self={contact.name || key.slice(0, 8)}
            sort={sort}
            onSort={setSort}
            now={now}
            from={from}
            to={to}
            radioSf={radioSf}
            rowActions={rowActions}
            toolbar={toolbar}
            subtitle={asOf !== null ? `Readings up to the playhead, as of ${new Date(asOf).toLocaleString()}; nothing after it is shown` : newestStored ? `Neighbour table fetched ${new Date(newestStored).toLocaleString()}; trace readings as they were run` : undefined}
            notice={
              <>
                <ErrorBox error={links.error ?? stored.error ?? fetchN.error} title="Neighbour data request failed" />
                <RequestPhase text={fetchN.phase || trace.phase} />
                {fetchN.isPending && !fetchN.phase && <p className="text-xs text-zinc-300">Fetching the neighbour table page by page; this can take a while on busy repeaters…</p>}
              </>
            }
          />
          <Card
            title="Around this repeater"
            subtitle={asOf !== null ? `Neighbours and route as of ${new Date(asOf).toLocaleString()}, not now. Ring 1 is the direct neighbours; the line shows the weaker direction.` : 'Ring 1 is the direct neighbours; the line shows the weaker direction. The bearing view shows which direction is weak.'}
            actions={asOf !== null ? <AsOfBadge asOf={asOf} onBack={() => tl.setAsOf(null)} /> : !twoPanels ? <Segmented label="Panel" size="xs" value={panel} onChange={setPanel} options={[{ value: 'ring', label: 'Rings' }, { value: 'polar', label: 'Bearing' }]} /> : undefined}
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
