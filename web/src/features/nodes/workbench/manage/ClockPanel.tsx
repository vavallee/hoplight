// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useMutation, useQuery } from '@tanstack/react-query'
import { Clock } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../../api/client'
import { qk } from '../../../../api/queryKeys'
import type { Contact } from '../../../../api/types'
import { useCan } from '../../../../auth/AuthContext'
import { missingPermissionText } from '../../../../auth/permissions'
import { Badge } from '../../../../components/Badge'
import { Button } from '../../../../components/Button'
import { Card } from '../../../../components/Card'
import { ErrorBox } from '../../../../components/ErrorBox'
import { RelativeTime } from '../../../../components/RelativeTime'
import { requestKey } from '../useInFlight'
import { cliCall } from './cliSession'
import { clockStatus, parseCliClock, skewFromLogin, skewText, syncOutcome } from './clock'
import { useStoredSession } from './session'

const utc = (ms: number) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
const STATUS_WORD = { ok: 'in step', drift: 'drifting', wrong: 'wrong', unset: 'never set' } as const

interface Outcome {
  at: number
  text: string
  skew: number | null
  refused?: boolean
}

/** Node clock against HopLight's: from the last login, from adverts, and from a `clock` read-back after a sync. */
export function ClockPanel({ contact }: { contact: Contact }) {
  const key = contact.public_key
  const can = useCan()
  const allowed = can('repeater:admin')
  const session = useStoredSession(key)
  const reach = useQuery({ queryKey: qk.contactReachability(key), queryFn: () => api.contactReachability(key) })
  const [phase, setPhase] = useState('')
  const [outcome, setOutcome] = useState<Outcome | null>(null)

  const readClock = async (): Promise<{ at: number; node: number | null; reply: string }> => {
    const sent = Date.now()
    const reply = await cliCall(contact, 'clock', setPhase)
    const node = parseCliClock(reply)
    return { at: sent, node, reply }
  }
  const read = useMutation({
    mutationKey: requestKey(key, 'clock'),
    mutationFn: readClock,
    onSuccess: (r) => setOutcome({ at: r.at, text: r.node === null ? `Unreadable reply: ${r.reply}` : `Clock reads ${utc(r.node)}`, skew: r.node === null ? null : Math.round((r.node - r.at) / 1000) }),
    onSettled: () => setPhase(''),
  })
  const sync = useMutation({
    mutationKey: requestKey(key, 'clock sync'),
    mutationFn: async () => {
      const reply = await cliCall(contact, 'clock sync', setPhase)
      const kind = syncOutcome(reply)
      const back = await readClock()
      return { reply, kind, back }
    },
    onSuccess: ({ reply, kind, back }) => {
      const skew = back.node === null ? null : Math.round((back.node - back.at) / 1000)
      const said = kind === 'set' ? 'Clock set.' : kind === 'ahead' ? 'Refused: the repeater clock is ahead of HopLight’s and the firmware never sets a clock backwards.' : `Unexpected reply: ${reply}`
      setOutcome({ at: back.at, text: `${said} Read back: ${back.node === null ? 'unreadable' : utc(back.node)}.`, skew, refused: kind !== 'set' })
    },
    onSettled: () => setPhase(''),
  })

  const loginSkew = session?.status === 'active' ? skewFromLogin(session, session.ts) : null
  const advertSkew = reach.data?.clock_skew_secs ?? null
  const rows: { k: string; secs: number; src: string; at?: number }[] = []
  if (loginSkew !== null && session) rows.push({ k: 'At login', secs: loginSkew, src: `login reply, node clock ${utc(session.server_time * 1000)}`, at: session.ts })
  if (advertSkew !== null) rows.push({ k: 'From adverts', secs: advertSkew, src: `advert time stamps${reach.data?.clock_status ? `, ${STATUS_WORD[reach.data.clock_status]}` : ''}` })
  if (outcome && outcome.skew !== null) rows.push({ k: 'Last read', secs: outcome.skew, src: 'clock command (minute resolution)', at: outcome.at })
  const worst = rows.length ? clockStatus(Math.max(...rows.map((r) => Math.abs(r.secs)))) : null
  const busy = read.isPending || sync.isPending
  const deny = allowed ? undefined : missingPermissionText('repeater:admin')

  return (
    <Card
      title="Clock"
      subtitle="Repeater clock against this server's"
      actions={
        <>
          <Button size="sm" variant="ghost" disabled={!allowed || busy} title={deny} loading={read.isPending} onClick={() => read.mutate()}>
            Read clock
          </Button>
          <Button size="sm" variant="primary" icon={<Clock className="h-3.5 w-3.5" />} disabled={!allowed || busy} title={deny} loading={sync.isPending} onClick={() => sync.mutate()}>
            Sync clock
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {worst && (
          <p className="flex flex-wrap items-center gap-2 text-sm text-zinc-100">
            <Badge tone={worst === 'ok' ? 'emerald' : worst === 'drift' ? 'amber' : 'red'}>{STATUS_WORD[worst]}</Badge>
            <span>{worst === 'ok' ? 'Within two minutes.' : worst === 'drift' ? 'Off by more than two minutes.' : 'Off by an hour or more: adverts and time stamps from this node are unreliable.'}</span>
          </p>
        )}
        {rows.length === 0 ? (
          <p className="text-sm text-zinc-300">No clock reading yet. Log in, or press Read clock.</p>
        ) : (
          <dl className="space-y-1.5 text-sm">
            {rows.map((r) => (
              <div key={r.k} className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-zinc-800/60 pb-1 last:border-0">
                <dt className="text-zinc-400">{r.k}</dt>
                <dd className="min-w-0 text-right text-zinc-100">
                  <span className="tabular-nums">{skewText(r.secs)}</span>
                  <span className="block text-[11px] text-zinc-400">
                    {r.src}
                    {r.at ? <>, <RelativeTime ms={r.at} className="text-zinc-400" /></> : null}
                  </span>
                </dd>
              </div>
            ))}
          </dl>
        )}
        {(read.isPending || sync.isPending) && (
          <p role="status" className="text-xs text-zinc-300">
            {phase || 'Waiting for the repeater'}…
          </p>
        )}
        {outcome && !busy && (
          <p role="status" className={`rounded-md border px-2 py-1.5 text-xs ${outcome.refused ? 'border-amber-500/60 text-amber-100' : 'border-zinc-700 text-zinc-200'}`}>
            {outcome.text}
            {outcome.skew !== null && ` Skew now ${skewText(outcome.skew)}.`}
          </p>
        )}
        <ErrorBox error={read.error ?? sync.error} title="Clock request failed" />
        <p className="text-xs text-zinc-400">Sync sends the time of HopLight's message to the repeater and reads the clock back. The firmware only moves a clock forward.</p>
      </div>
    </Card>
  )
}
