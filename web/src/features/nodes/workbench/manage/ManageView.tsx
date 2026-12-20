// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { Contact } from '../../../../api/types'
import { ClockPanel } from './ClockPanel'
import { ManageConsole } from './ManageConsole'
import { AclPanel, OwnerPanel } from './OwnerAclPanel'
import { SessionStrip } from './SessionStrip'
import { SettingsPanel } from './SettingsPanel'
import { StatusPanel } from './StatusPanel'
import { TelemetryPanel } from './TelemetryPanel'

/**
 * The manage view. Phone order (one column): session, status, clock, settings, console, telemetry, owner, access list.
 * From xl: the session strip across the top, then status, clock, telemetry, owner and ACL on the left, settings and console on the right.
 */
export function ManageView({ contact }: { contact: Contact }) {
  return (
    <div className="space-y-4">
      <SessionStrip contact={contact} />
      <div className="flex flex-col gap-4 xl:grid xl:grid-cols-2 xl:items-start">
        <div className="contents xl:flex xl:flex-col xl:gap-4">
          <div className="order-1 xl:order-none">
            <StatusPanel contact={contact} />
          </div>
          <div className="order-2 xl:order-none">
            <ClockPanel contact={contact} />
          </div>
          <div className="order-6 xl:order-none">
            <TelemetryPanel contact={contact} />
          </div>
          <div className="order-7 xl:order-none">
            <OwnerPanel contact={contact} />
          </div>
          <div className="order-8 xl:order-none">
            <AclPanel contact={contact} />
          </div>
        </div>
        <div className="contents xl:flex xl:flex-col xl:gap-4">
          <div className="order-3 xl:order-none">
            <SettingsPanel contact={contact} />
          </div>
          <div className="order-4 xl:order-none">
            <ManageConsole contact={contact} />
          </div>
        </div>
      </div>
    </div>
  )
}
