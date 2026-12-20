// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useQueryClient } from '@tanstack/react-query'
import { Activity, Clock, Ellipsis, HeartPulse, Info, Route, Stethoscope, Waypoints } from 'lucide-react'
import { Link } from 'react-router'
import { api } from '../../../api/client'
import { qk } from '../../../api/queryKeys'
import type { Contact, Reachability } from '../../../api/types'
import { useCan } from '../../../auth/AuthContext'
import { missingPermissionText } from '../../../auth/permissions'
import { Button, buttonSizes, buttonVariants } from '../../../components/Button'
import { useToast } from '../../../components/Toast'
import { AutoRefresh } from '../repeater/AutoRefresh'
import { RequestPhase, useRequest } from './manage/useRequest'
import { traceHashSize, traceRelayHash } from './traceHash'

const linkBtn = `inline-flex items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500 ${buttonVariants.secondary} ${buttonSizes.md}`

/** Hash path for a trace to the repeater: out through the relays, the repeater, and back the same way. Null when a relay's hash is unknown. */
export function tracePath(reach: Reachability): { hops: string[]; hashSize: number } | null {
  const hs = traceHashSize(reach.hash_size || 1)
  const target = reach.public_key.slice(0, hs * 2)
  if (reach.route === 'unknown') return null
  if (reach.route === 'direct') return { hops: [target], hashSize: hs }
  const relays = reach.path.map((h) => traceRelayHash(h, hs))
  if (relays.length === 0 || relays.length < (reach.hops ?? 0) || relays.some((h) => !h)) return null
  const hashes = relays as string[]
  return { hops: [...hashes, target, ...[...hashes].reverse()], hashSize: hs }
}

export interface Reason {
  action: string
  text: string
}

/** The header's primary actions. A disabled action says why, in the button's title and in the line below. */
export function ActionBar({ contact, reach, loggedIn }: { contact: Contact; reach: Reachability; loggedIn: boolean }) {
  const key = contact.public_key
  const can = useCan()
  const qc = useQueryClient()
  const toast = useToast()
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: qk.contactReachability(key) })
    void qc.invalidateQueries({ queryKey: ['contacts', 'links', key] })
    void qc.invalidateQueries({ queryKey: qk.diagPolicy })
  }
  const status = useRequest(contact, 'status request', () => api.repeaterStatus(key), {
    onSuccess: (s) => {
      qc.setQueryData(qk.repeaterStatus(key), s)
      void qc.invalidateQueries({ queryKey: qk.contactHistory(key, 'status') })
      refresh()
    },
    onError: (e) => {
      toast.error('Status request failed', e)
      refresh()
    },
  })
  const path = tracePath(reach)
  const trace = useRequest(contact, 'trace', () => api.trace({ hops: path?.hops ?? [], hash_size: path?.hashSize ?? 1 }), {
    login: false,
    onSuccess: (r) => {
      if (r.ok) toast.success('Trace returned', `${r.snrs?.length ?? 0} hops measured in ${r.duration_ms} ms`)
      else toast.error('Trace did not return', r.error ?? 'No reply')
      refresh()
    },
    onError: (e) => {
      toast.error('Trace failed', e)
      refresh()
    },
  })
  const clock = useRequest(contact, 'clock sync', () => api.repeaterCli(key, 'clock sync'), {
    onSuccess: (r) => {
      toast.success('Clock sync sent', r.reply || undefined)
      void qc.invalidateQueries({ queryKey: qk.contactReachability(key) })
      refresh()
    },
    onError: (e) => toast.error('Clock sync failed', e),
  })
  const busy = status.isPending || trace.isPending || clock.isPending
  const diagnose = can('network:diagnose')
  const admin = can('repeater:admin')
  const reasons: Reason[] = []
  const noDiag = missingPermissionText('network:diagnose')
  if (!diagnose) reasons.push({ action: 'Request status and Trace', text: noDiag })
  if (diagnose && !path) reasons.push({ action: 'Trace', text: reach.route === 'unknown' ? 'the route is unknown, so there is no path to trace' : 'a relay on the route has no known hash' })
  if (!admin) reasons.push({ action: 'Clock sync', text: missingPermissionText('repeater:admin') })
  else if (!loggedIn) reasons.push({ action: 'Clock sync', text: 'log in first (Manage view)' })
  const clockOff = !admin || !loggedIn
  const reasonFor = (a: string) => reasons.find((r) => r.action.includes(a))?.text
  const secondary = (
    <>
      <Link to={`/diagnostics/link-test?repeater=${key}`} className={linkBtn} title="Traces to this repeater and through it to a neighbour, with status and neighbours before and after">
        <Stethoscope className="h-3.5 w-3.5" aria-hidden="true" /> Link test
      </Link>
      <span title={clockOff ? reasonFor('Clock sync') : 'Set the repeater clock from this server'} className="inline-flex">
        <Button icon={<Clock className="h-3.5 w-3.5" />} disabled={clockOff || busy} loading={clock.isPending} onClick={() => clock.mutate()}>
          Clock sync
        </Button>
      </span>
    </>
  )
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Actions for this repeater">
        <span title={diagnose ? 'Ask the repeater for its status: one packet over the mesh' : noDiag} className="inline-flex">
          <Button variant="primary" icon={<Activity className="h-3.5 w-3.5" />} disabled={!diagnose || busy} loading={status.isPending} onClick={() => status.mutate()}>
            Request status
          </Button>
        </span>
        <span title={!diagnose ? noDiag : !path ? reasonFor('Trace') : 'Trace out through the relays, to the repeater and back'} className="inline-flex">
          <Button icon={<Route className="h-3.5 w-3.5" />} disabled={!diagnose || !path || busy} loading={trace.isPending} onClick={() => trace.mutate()}>
            Trace
          </Button>
        </span>
        <div className="hidden items-center gap-2 sm:flex">{secondary}</div>
        <details className="group relative max-sm:open:w-full">
          <summary className={`${linkBtn} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>
            <Ellipsis className="h-4 w-4" aria-hidden="true" /> More
          </summary>
          <div className="mt-1 w-full space-y-1 rounded-md border border-zinc-700 bg-zinc-900 p-2 shadow-lg sm:absolute sm:right-0 sm:left-auto sm:z-20 sm:w-64">
            <div className="flex flex-col gap-2 sm:hidden">{secondary}</div>
            <Link to={`/diagnostics?hops=${key.slice(0, 8)}`} className="flex items-center gap-2 rounded px-2 py-1.5 text-sm text-zinc-200 hover:bg-zinc-800" title="A single trace from my radio to this repeater and back">
              <Waypoints className="h-3.5 w-3.5" aria-hidden="true" /> Trace tool
            </Link>
            <Link to="/diagnostics/discover" className="flex items-center gap-2 rounded px-2 py-1.5 text-sm text-zinc-200 hover:bg-zinc-800" title="Ask nearby repeaters to answer">
              <Info className="h-3.5 w-3.5" aria-hidden="true" /> Neighbour discovery
            </Link>
            <Link to="/health?tab=links" className="flex items-center gap-2 rounded px-2 py-1.5 text-sm text-zinc-200 hover:bg-zinc-800" title="Links between repeaters heard by my radio">
              <HeartPulse className="h-3.5 w-3.5" aria-hidden="true" /> Network links
            </Link>
            <div className="border-t border-zinc-800 pt-2">
              <AutoRefresh contact={contact} />
            </div>
          </div>
        </details>
      </div>
      <RequestPhase text={status.phase || trace.phase || clock.phase} />
      {reasons.length > 0 && (
        <ul className="space-y-0.5 text-xs text-zinc-400" aria-label="Why some actions are unavailable">
          {reasons.map((r) => (
            <li key={r.action}>
              {r.action}: {r.text}.
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
