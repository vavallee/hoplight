// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { api } from '../../../api/client'
import { useRadio } from '../../../api/hooks'
import { qk } from '../../../api/queryKeys'
import type { ReachedThrough, RouteHistory, RouteSegments } from '../../../api/remoteTypes'
import type { Contact, LinkSample, Reachability } from '../../../api/types'
import { ErrorBox } from '../../../components/ErrorBox'
import { decodeLimit } from '../../../lib/loraLimits'
import { HopSnrPanels } from './HopSnrPanels'
import { ReachedThroughList } from './ReachedThroughList'
import { RouteHistoryBand } from './RouteHistoryBand'
import { RouteStrip } from './RouteStrip'
import { buildRouteModel } from './routeModel'
import { useMediaQuery } from './useMediaQuery'
import { useWorkbenchState } from './useWorkbenchState'

const DAY = 86_400_000
const DEFAULT_RANGE_MS = 7 * DAY

/** Query state of one block: loading, failed, or loaded. */
export interface BlockState {
  loading: boolean
  error?: unknown
}

export interface RemoteLaneViewProps {
  reach: Reachability
  contactName: string
  selfName: string
  sf: number | null
  limitDb: number | null
  links: LinkSample[]
  segments?: RouteSegments
  history?: RouteHistory
  reached?: ReachedThrough
  q: { segments: BlockState; history: BlockState; reached: BlockState }
  /** The range every block covers, Unix ms, and how to say it. */
  from: number
  to: number
  rangeLabel: string
  vertical: boolean
  reduceMotion: boolean
  now: number
}

function Block({ id, title, hint, state, children }: { id: string; title: string; hint?: string; state?: BlockState; children?: ReactNode }) {
  return (
    <section aria-labelledby={id} className="space-y-2 border-t border-zinc-800 pt-3 first:border-t-0 first:pt-0" data-block={id}>
      <div>
        <h3 id={id} className="text-sm font-semibold text-zinc-100">
          {title}
        </h3>
        {hint && <p className="text-xs text-zinc-300">{hint}</p>}
      </div>
      {state?.error ? <ErrorBox error={state.error} title={`Could not load ${title.toLowerCase()}`} /> : state?.loading ? <div className="h-16 animate-pulse rounded bg-zinc-800/60" role="status" aria-label={`Loading ${title.toLowerCase()}`} /> : children}
    </section>
  )
}

/** The Remote lane laid out; all data arrives as props so each state can be rendered and tested alone. */
export function RemoteLaneView(p: RemoteLaneViewProps) {
  const direct = p.reach.route === 'direct'
  const unknown = p.reach.route === 'unknown'
  const model = buildRouteModel({ reach: p.reach, links: p.links, selfName: p.selfName, targetName: p.contactName, sf: p.sf, limitDb: p.limitDb, segments: p.segments })
  const relays = p.reach.hops ?? 0
  return (
    <section aria-labelledby="remote-lane" className="space-y-4 rounded-lg border border-sky-900/60 bg-zinc-900 p-3 sm:p-4" data-testid="remote-lane" data-route={p.reach.route}>
      <header>
        <h2 id="remote-lane" className="flex flex-wrap items-baseline gap-x-3 text-base font-semibold text-zinc-50">
          Remote
          <span className="text-sm font-normal text-zinc-300">through relays · {p.rangeLabel}</span>
        </h2>
        <p className="text-xs text-zinc-300">
          Anything that crosses at least one relay: the route my radio uses to reach this repeater, and the nodes that reach, or are reached, through it. One radio hop, my radio to this repeater or this repeater to a neighbour it hears directly, is in the Direct lane.
        </p>
      </header>

      {direct && (
        <p className="rounded-md bg-emerald-500/10 px-3 py-2 text-sm text-emerald-100 ring-1 ring-emerald-500/30 ring-inset" data-testid="direct-note">
          The route to this repeater is direct: no relay in between, so there is no remote route to show. Its readings are in the Direct lane. What follows is the other half of Remote, the nodes that are reached through this repeater.
        </p>
      )}

      {!direct && (
        <>
          <Block id="remote-route" title="Route to this repeater" hint={unknown ? undefined : `${relays} ${relays === 1 ? 'relay' : 'relays'}, ${p.segments?.source === 'trace' ? 'taken from the newest trace through relays' : p.reach.route_source === 'last_hops' ? 'counted from the last packet heard; the relays are not known' : 'from the route stored on my radio'}. Each hop shows the SNR heard both ways and its margin over the decode limit.`} state={p.q.segments}>
            {unknown ? (
              <p className="text-sm text-zinc-300" data-testid="route-unknown">
                My radio has no stored route to this repeater, so packets to it are flooded and may take different relays each time. A path discovery stores one.
                {p.segments && p.segments.source === 'trace' && p.segments.nodes.length > 2 && ` The newest trace went through ${p.segments.nodes.slice(1, -1).map((n) => n.name || n.hash || 'a relay').join(' → ')}.`}
              </p>
            ) : (
              <RouteStrip model={model} vertical={p.vertical} reduceMotion={p.reduceMotion} now={p.now} />
            )}
          </Block>

          <Block id="remote-history" title="Route history" hint="Which relays my radio had stored for this repeater, and when the stored route changed." state={p.q.history}>
            {p.history && <RouteHistoryBand history={p.history} from={p.from} to={p.to} now={p.now} />}
          </Block>

          <Block id="remote-snr" title="SNR per hop" hint="Trace readings for every hop of the route, one panel per hop." state={p.q.segments}>
            {p.segments && p.segments.segments.length > 0 ? (
              <HopSnrPanels segments={p.segments.segments} from={p.from} to={p.to} limitDb={p.limitDb} sf={p.sf} now={p.now} />
            ) : (
              <p className="text-sm text-zinc-300">There is no route to chart.</p>
            )}
          </Block>
        </>
      )}

      <Block id="remote-reached" title="Reached through this repeater" hint="Nodes whose stored route from my radio, or whose adverts, pass through this repeater: it relays for them. A hash that fits more than one repeater is marked." state={p.q.reached}>
        {p.reached && <ReachedThroughList nodes={p.reached.nodes} now={p.now} />}
      </Block>
    </section>
  )
}

const rangeText = (from: number | null, to: number | null): string => {
  if (from === null && to === null) return 'last 7 days'
  const d = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  return `${from === null ? 'earlier' : d(from)} to ${to === null ? 'now' : d(to)}`
}

/** The Remote lane for one repeater: loads the route, its history, the hop readings and who is reached through it. */
export function RemoteLane({ contact }: { contact: Contact }) {
  const key = contact.public_key
  const { state } = useWorkbenchState()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])
  // The default range asks the server for a duration, so every refresh moves with the clock.
  const range = state.from === null && state.to === null ? { since: '168h' } : { ...(state.from !== null && { from: state.from }), ...(state.to !== null && { to: state.to }) }
  const rkey = JSON.stringify(range)
  const from = state.from ?? (state.to ?? now) - DEFAULT_RANGE_MS
  const to = state.to ?? now

  const reach = useQuery({ queryKey: qk.contactReachability(key), queryFn: () => api.contactReachability(key), refetchInterval: 60_000 })
  const links = useQuery({ queryKey: qk.contactLinks(key, '168h'), queryFn: () => api.contactLinks(key, '168h'), refetchInterval: 60_000 })
  const segments = useQuery({ queryKey: qk.contactRouteSegments(key, rkey), queryFn: () => api.contactRouteSegments(key, range), refetchInterval: 60_000 })
  const history = useQuery({ queryKey: qk.contactRouteHistory(key, rkey), queryFn: () => api.contactRouteHistory(key, range), refetchInterval: 60_000 })
  const reached = useQuery({ queryKey: qk.contactReachedThrough(key, rkey), queryFn: () => api.contactReachedThrough(key, range), refetchInterval: 60_000 })
  const radio = useRadio()
  const vertical = !useMediaQuery('(min-width: 640px)')
  const reduceMotion = useMediaQuery('(prefers-reduced-motion: reduce)')

  if (reach.isError && !reach.data) return <ErrorBox error={reach.error} title="Could not load the remote route" />
  if (!reach.data) return <div className="h-32 animate-pulse rounded-lg border border-zinc-800 bg-zinc-900" role="status" aria-label="Loading remote lane" />
  const sf = radio.data?.state.self?.sf ?? null
  const q = (r: { isLoading: boolean; isError: boolean; error: unknown; data: unknown }): BlockState => ({ loading: r.isLoading, error: r.isError && !r.data ? r.error : undefined })
  return (
    <RemoteLaneView
      reach={reach.data}
      contactName={contact.name || 'this repeater'}
      selfName={radio.data?.state.self?.name || 'My radio'}
      sf={sf}
      limitDb={radio.data?.decode_limit_db ?? decodeLimit(sf)}
      links={links.data ?? []}
      segments={Array.isArray(segments.data?.segments) ? segments.data : undefined}
      history={Array.isArray(history.data?.routes) ? history.data : undefined}
      reached={Array.isArray(reached.data?.nodes) ? reached.data : undefined}
      q={{ segments: q(segments), history: q(history), reached: q(reached) }}
      from={from}
      to={to}
      rangeLabel={rangeText(state.from, state.to)}
      vertical={vertical}
      reduceMotion={reduceMotion}
      now={now}
    />
  )
}
