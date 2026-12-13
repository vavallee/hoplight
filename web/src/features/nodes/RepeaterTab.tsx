// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useState } from 'react'
import type { Contact, LoginResult } from '../../api/types'
import { AclCard, OwnerCard } from './repeater/AclOwnerCards'
import { CliCard } from './repeater/CliCard'
import { LoginCard } from './repeater/LoginCard'
import { NeighboursCard } from './repeater/NeighboursCard'
import { RepeaterHistory } from './repeater/RepeaterHistory'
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
      <RepeaterHistory contact={contact} />
      <div className="grid gap-4 xl:grid-cols-2">
        <div className="space-y-4">
          <LoginCard contact={contact} result={login} onResult={setLogin} />
          <StatusCard contact={contact} />
          <TelemetryCard contact={contact} />
          <OwnerCard contact={contact} />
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
