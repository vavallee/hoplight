// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { Contact } from '../../../api/types'
import { Tabs, type TabDef } from '../../../components/Tabs'
import { ConnectionHeader } from './ConnectionHeader'
import { DirectView } from './direct/DirectView'
import { ManageView } from './manage/ManageView'
import { useStoredSession } from './manage/session'
import { CommandPalette } from './palette/CommandPalette'
import { RangeBar } from './page/RangeBar'
import { TimelineScrubber } from './page/TimelineScrubber'
import { useWorkbenchRange } from './page/useWorkbenchRange'
import { RemoteLane } from './RemoteLane'
import { AimView } from './aim/AimView'
import { ExperimentView } from './ExperimentView'
import { useWorkbenchState, type WorkbenchView } from './useWorkbenchState'

const VIEW_TABS: TabDef<WorkbenchView>[] = [
  { id: 'links', label: 'Links', title: 'How this repeater hears its neighbours and how my radio reaches it' },
  { id: 'experiment', label: 'Experiment', title: 'Markers, before and after comparison, hour-of-day maps and past link tests' },
  { id: 'manage', label: 'Manage', title: 'Session, settings, clock, console, status, access list' },
]

/**
 * The repeater workbench: a connection header that is always first on screen,
 * then one view chosen by ?view= (links, experiment, manage). Later steps
 * replace the cards inside each view; the header and the URL state stay.
 */
export function Workbench({ contact }: { contact: Contact }) {
  // The login record is kept per repeater in sessionStorage (manage/session.ts), so a reload keeps it.
  const session = useStoredSession(contact.public_key)
  const { state, set } = useWorkbenchState()
  const rangeCtl = useWorkbenchRange()
  const view = state.view
  return (
    <div className="space-y-3">
      <ConnectionHeader contact={contact} loggedIn={session?.status === 'active'} />
      <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
        <Tabs tabs={VIEW_TABS} value={view} onChange={(v) => set({ view: v })} label="Workbench views" idPrefix="wb" className="min-w-0 flex-1" />
        <CommandPalette contact={contact} views={VIEW_TABS.map((t) => ({ id: t.id, label: String(t.label) }))} />
      </div>
      {(view === 'links' || view === 'experiment') && (
        <div className="space-y-2">
          <RangeBar range={rangeCtl.range} isDefault={rangeCtl.isDefault} label={rangeCtl.label} onPreset={rangeCtl.setPreset} onCustom={rangeCtl.setCustom} onReset={rangeCtl.reset} />
          {view === 'links' && <TimelineScrubber contact={contact} />}
        </div>
      )}
      <div role="tabpanel" id={`wb-panel-${view}`} aria-labelledby={`wb-${view}`} className="space-y-4">
        {view === 'links' && (
          <>
            <DirectView contact={contact} />
            <RemoteLane contact={contact} />
          </>
        )}
        {view === 'experiment' && <ExperimentView contact={contact} />}
        {view === 'aim' && <AimView contact={contact} />}
        {view === 'manage' && <ManageView contact={contact} />}
      </div>
    </div>
  )
}
