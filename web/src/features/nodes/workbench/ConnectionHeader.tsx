// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useQuery } from '@tanstack/react-query'
import clsx from 'clsx'
import { CircleHelp, Radio, TriangleAlert, Waypoints } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api } from '../../../api/client'
import { useRadio } from '../../../api/hooks'
import { qk } from '../../../api/queryKeys'
import type { RouteSegments } from '../../../api/remoteTypes'
import { txPacing } from '../../../api/types'
import type { Contact, LinkSample, RadioResponse, Reachability, TxPacing } from '../../../api/types'
import { ErrorBox } from '../../../components/ErrorBox'
import { decodeLimit } from '../../../lib/loraLimits'
import { ActionBar } from './ActionBar'
import { keyFigures, KeyFigures } from './KeyFigures'
import { PaceMeter } from './PaceMeter'
import { ReachChip } from './ReachChip'
import { RouteStrip, type InFlight } from './RouteStrip'
import { buildRouteModel, type RouteModel } from './routeModel'
import { useInFlight } from './useInFlight'
import { useLatestStatus } from './useLatestStatus'
import { useMediaQuery } from './useMediaQuery'

/** How long since the server last answered before the header calls its own data old. */
const FETCH_STALE_MS = 10 * 60_000

const BADGE: Record<RouteModel['kind'], { icon: typeof Radio; cls: string }> = {
  direct: { icon: Radio, cls: 'bg-emerald-500/10 text-emerald-200 ring-emerald-500/40' },
  remote: { icon: Waypoints, cls: 'bg-sky-500/10 text-sky-200 ring-sky-500/40' },
  unknown: { icon: CircleHelp, cls: 'bg-zinc-800 text-zinc-200 ring-zinc-500' },
}

export function RouteBadge({ model }: { model: RouteModel }) {
  const { icon: Icon, cls } = BADGE[model.kind]
  return (
    <span className={clsx('inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm font-bold tracking-wide sm:px-3 sm:text-base ring-1 ring-inset', cls)} data-route={model.kind}>
      <Icon className="h-4 w-4" aria-hidden="true" />
      {model.badge}
    </span>
  )
}

export function MismatchBar({ model, contactKey }: { model: RouteModel; contactKey: string }) {
  if (!model.pathDisagrees) return null
  const stored = model.storedHops
  return (
    <div role="alert" className="flex items-start gap-2 rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-200 ring-1 ring-amber-500/40 ring-inset" data-testid="path-mismatch">
      <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>
        Path mismatch: the stored route has {stored ?? 'an unknown number of'} {stored === 1 ? 'relay' : 'relays'} but the last packet from this node arrived with {model.lastHops ?? 'an unknown number of'} {model.lastHops === 1 ? 'hop' : 'hops'}. The return path can
        legitimately differ from the stored one. <Link to={`/nodes/${contactKey}/path`} className="underline hover:text-amber-100">Open the Path tab</Link>
      </span>
    </div>
  )
}

export interface HeaderViewProps {
  contact: Contact
  reach: Reachability
  links: LinkSample[]
  /** Readings for every hop of a remote route; without them only the hop into the repeater has any. */
  segments?: RouteSegments
  selfName: string
  sf: number | null
  limitDb: number | null
  loggedIn: boolean
  fetchedAt: number
  fetchFailed: boolean
  pacing?: TxPacing
  pacingFetchedAt: number
  inFlight: InFlight
  status?: Parameters<typeof keyFigures>[0]['status']
  statusAt: number | null
  vertical: boolean
  reduceMotion: boolean
  now: number
}

/** The header laid out; all data arrives as props so each state can be rendered and tested alone. */
export function ConnectionHeaderView(p: HeaderViewProps) {
  const model = buildRouteModel({ reach: p.reach, links: p.links, selfName: p.selfName, targetName: p.contact.name || 'this repeater', sf: p.sf, limitDb: p.limitDb, segments: p.segments })
  const stale = p.fetchFailed || p.now - p.fetchedAt > FETCH_STALE_MS
  const figures = keyFigures({ reach: p.reach, status: p.status, statusAt: p.statusAt, lastSnr: p.contact.last_snr, lastSeenMs: p.contact.last_seen ? p.contact.last_seen * 1000 : null, now: p.now })
  const waited = p.inFlight.startedAt ? Math.max(0, Math.round((p.now - p.inFlight.startedAt) / 1000)) : 0
  return (
    <section aria-label="Connection" className="flex flex-col gap-3 rounded-lg border border-zinc-800 bg-zinc-900 p-3 sm:p-4" data-testid="connection-header">
      <div className="order-1 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <ReachChip reach={p.reach} fetchedAt={p.fetchedAt} stale={stale} now={p.now} trailing={<RouteBadge model={model} />} />
        <PaceMeter pacing={p.pacing} fetchedAt={p.pacingFetchedAt} />
      </div>
      <div className="order-3 sm:order-2">
        <MismatchBar model={model} contactKey={p.contact.public_key} />
        <div className={clsx(model.pathDisagrees && 'mt-2')}>
          <RouteStrip model={model} inFlight={p.inFlight} vertical={p.vertical} reduceMotion={p.reduceMotion} now={p.now} />
        </div>
        <div role="status" className="min-h-4 text-xs text-zinc-300">
          {p.inFlight.active && `Waiting for the ${p.inFlight.what ?? 'request'} to come back, ${waited} s`}
          {p.inFlight.failed && !p.inFlight.active && <span className="text-amber-300">The last {p.inFlight.what ?? 'request'} did not return.</span>}
        </div>
      </div>
      <div className="order-2 sm:order-3">
        <ActionBar contact={p.contact} reach={p.reach} loggedIn={p.loggedIn} />
      </div>
      <div className="order-4 border-t border-zinc-800 pt-3">
        <KeyFigures figures={figures} now={p.now} />
      </div>
    </section>
  )
}

/** Connection header for one repeater: loads reachability, link samples, radio, pacing and the newest status, and keeps them fresh. */
export function ConnectionHeader({ contact, loggedIn }: { contact: Contact; loggedIn: boolean }) {
  const key = contact.public_key
  const reach = useQuery({ queryKey: qk.contactReachability(key), queryFn: () => api.contactReachability(key), refetchInterval: 60_000 })
  const links = useQuery({ queryKey: qk.contactLinks(key, '168h'), queryFn: () => api.contactLinks(key, '168h'), refetchInterval: 60_000 })
  const segments = useQuery({ queryKey: qk.contactRouteSegments(key, '168h'), queryFn: () => api.contactRouteSegments(key, { since: '168h' }), refetchInterval: 60_000 })
  const tx = useQuery({ queryKey: qk.radioTx, queryFn: api.radioTx, refetchInterval: 15_000 })
  const radio = useRadio()
  const { status, at } = useLatestStatus(key)
  const inFlight = useInFlight(key)
  const vertical = !useMediaQuery('(min-width: 640px)')
  const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)')
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), inFlight.active ? 1000 : 15_000)
    return () => clearInterval(t)
  }, [inFlight.active])
  if (reach.isError && !reach.data) return <ErrorBox error={reach.error} title="Could not load reachability" />
  if (!reach.data) return <div className="h-40 animate-pulse rounded-lg border border-zinc-800 bg-zinc-900" role="status" aria-label="Loading connection" />
  const r: RadioResponse | undefined = radio.data
  const sf = r?.state.self?.sf ?? null
  const limit = r?.decode_limit_db ?? decodeLimit(sf)
  return (
    <ConnectionHeaderView
      contact={contact}
      reach={reach.data}
      links={links.data ?? []}
      segments={segments.data}
      selfName={r?.state.self?.name || 'My radio'}
      sf={sf}
      limitDb={limit}
      loggedIn={loggedIn}
      fetchedAt={reach.dataUpdatedAt}
      fetchFailed={reach.isError}
      pacing={tx.data ? txPacing(tx.data) : undefined}
      pacingFetchedAt={tx.dataUpdatedAt}
      inFlight={inFlight}
      status={status}
      statusAt={at}
      vertical={vertical}
      reduceMotion={reduceMotion}
      now={now}
    />
  )
}
