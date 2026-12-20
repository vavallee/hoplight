// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { Activity, HeartPulse, Route, Stethoscope } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import type { Contact, LoginResult } from '../../api/types'
import { AclCard, OwnerCard } from './repeater/AclOwnerCards'
import { AnonymousCard } from './repeater/AnonymousCard'
import { CliCard } from './repeater/CliCard'
import { LoginCard } from './repeater/LoginCard'
import { NeighboursCard } from './repeater/NeighboursCard'
import { AutoRefresh } from './repeater/AutoRefresh'
import { RepeaterPerformance } from './repeater/RepeaterPerformance'
import { StatusCard } from './repeater/StatusCard'
import { TelemetryCard } from './repeater/TelemetryCard'

export function RepeaterTab({ contact }: { contact: Contact }) {
  // Login state is per page visit: the repeater session times out on its own.
  const [login, setLogin] = useState<LoginResult | null>(null)
  const what = contact.type === 3 ? 'room server' : 'repeater'
  return (
    <div className="space-y-3">
      <p className="text-xs text-zinc-400">
        Each request below is sent over the mesh to {contact.name || `this ${what}`}, and the figures are what the {what} reports about itself. How well your
        own radio hears it is in the header above. Most {what}s answer only after you log in.
      </p>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Tests and views for this repeater" className="flex flex-wrap gap-2">
          {[
            { to: `/diagnostics/link-test?repeater=${contact.public_key}`, label: 'Link test', icon: Stethoscope, title: 'Traces to this repeater and through it to a neighbour, with status and neighbours before and after' },
            { to: `/diagnostics?hops=${contact.public_key.slice(0, 8)}`, label: 'Trace to it', icon: Route, title: 'A single trace from my radio to this repeater and back' },
            { to: '/diagnostics/discover', label: 'Neighbour discovery', icon: Activity, title: 'Ask nearby repeaters to answer' },
            { to: '/health?tab=links', label: 'Network links', icon: HeartPulse, title: 'Links between repeaters heard by my radio' },
          ].map((l) => (
            <Link
              key={l.label}
              to={l.to}
              title={l.title}
              className="inline-flex h-7 items-center gap-1.5 rounded-md bg-zinc-800 px-2.5 text-xs font-medium text-zinc-100 ring-1 ring-zinc-700 ring-inset hover:bg-zinc-700"
            >
              <l.icon className="h-3.5 w-3.5" aria-hidden="true" /> {l.label}
            </Link>
          ))}
        </nav>
        <AutoRefresh contact={contact} />
      </div>
      <RepeaterPerformance contact={contact} />
      <div className="grid gap-4 xl:grid-cols-2">
        <div className="space-y-4">
          <LoginCard contact={contact} result={login} onResult={setLogin} />
          <StatusCard contact={contact} />
          <TelemetryCard contact={contact} />
          <OwnerCard contact={contact} />
          {contact.type === 2 && <AnonymousCard contact={contact} />}
        </div>
        <div className="space-y-4">
          <CliCard contact={contact} />
          <NeighboursCard contact={contact} />
          <AclCard contact={contact} />
        </div>
      </div>
    </div>
  )
}
