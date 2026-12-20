// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useState } from 'react'
import type { Contact, LoginResult } from '../../../api/types'
import { Tabs, type TabDef } from '../../../components/Tabs'
import { AclCard, OwnerCard } from '../repeater/AclOwnerCards'
import { CliCard } from '../repeater/CliCard'
import { LoginCard } from '../repeater/LoginCard'
import { ConnectionHeader } from './ConnectionHeader'
import { DirectView } from './direct/DirectView'
import { RemoteLane } from './RemoteLane'
import { AimView } from './aim/AimView'
import { ExperimentView } from './ExperimentView'
import { useWorkbenchState, type WorkbenchView } from './useWorkbenchState'

const VIEW_TABS: TabDef<WorkbenchView>[] = [
  { id: 'links', label: 'Links', title: 'How this repeater hears its neighbours and how my radio reaches it' },
  { id: 'experiment', label: 'Experiment', title: 'Markers, before and after comparison, hour-of-day maps and past link tests' },
  { id: 'manage', label: 'Manage', title: 'Log in, run commands, read the access list' },
]

/**
 * The repeater workbench: a connection header that is always first on screen,
 * then one view chosen by ?view= (links, experiment, manage). Later steps
 * replace the cards inside each view; the header and the URL state stay.
 */
export function Workbench({ contact }: { contact: Contact }) {
  // Login state is per page visit: the repeater session times out on its own.
  const [login, setLogin] = useState<LoginResult | null>(null)
  const { state, set } = useWorkbenchState()
  const view = state.view
  return (
    <div className="space-y-3">
      <ConnectionHeader contact={contact} loggedIn={login?.ok === true} />
      <Tabs tabs={VIEW_TABS} value={view} onChange={(v) => set({ view: v })} label="Workbench views" idPrefix="wb" />
      <div role="tabpanel" id={`wb-panel-${view}`} aria-labelledby={`wb-${view}`} className="space-y-4">
        {view === 'links' && (
          <>
            <DirectView contact={contact} />
            <RemoteLane contact={contact} />
          </>
        )}
        {view === 'experiment' && <ExperimentView contact={contact} />}
        {view === 'aim' && <AimView contact={contact} />}
        {view === 'manage' && (
          <div className="grid gap-4 xl:grid-cols-2">
            <div className="space-y-4">
              <LoginCard contact={contact} result={login} onResult={setLogin} />
              <OwnerCard contact={contact} />
            </div>
            <div className="space-y-4">
              <CliCard contact={contact} />
              <AclCard contact={contact} />
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
