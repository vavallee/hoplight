// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, api } from '../../../../api/client'
import { ALL_PERMISSIONS, type Contact, type LoginResult } from '../../../../api/types'
import { StaticAuthProvider } from '../../../../auth/AuthContext'
import { ToastProvider } from '../../../../components/Toast'
import { StatusCard } from '../../repeater/StatusCard'
import { TelemetryCard } from '../../repeater/TelemetryCard'
import { allowanceRetry } from './cliSession'
import { AclPanel, OwnerPanel } from './OwnerAclPanel'
import { StatusPanel } from './StatusPanel'
import { TelemetryPanel } from './TelemetryPanel'

const K = 'a1'.repeat(32)
const contact = { public_key: K, name: 'Pine Hill RPT', type: 2, has_saved_password: true } as unknown as Contact
const good: LoginResult = { ok: true, admin: true, role: 'admin', permissions: 3, server_time: 1, firmware_level: 9 }
const tooMany = () => new ApiError(400, 'you have started too many transmissions in the last minute')

function wrap(ui: ReactElement) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <StaticAuthProvider permissions={ALL_PERMISSIONS}>
          <ToastProvider>{ui}</ToastProvider>
        </StaticAuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  )
}

const click = (name: RegExp) => act(async () => void fireEvent.click(screen.getByRole('button', { name })))

let was = allowanceRetry.waitMs
beforeEach(() => {
  sessionStorage.clear()
  vi.restoreAllMocks()
  was = allowanceRetry.waitMs
  allowanceRetry.waitMs = 30
  vi.spyOn(api, 'contactHistory').mockResolvedValue([])
  vi.spyOn(api, 'repeaterLogin').mockResolvedValue(good)
})
afterEach(() => {
  allowanceRetry.waitMs = was
})

const cases: { name: string; ui: () => ReactElement; button: RegExp; spy: () => ReturnType<typeof vi.spyOn> }[] = [
  { name: 'Status panel', ui: () => <StatusPanel contact={contact} />, button: /request status/i, spy: () => vi.spyOn(api, 'repeaterStatus') },
  { name: 'Telemetry panel', ui: () => <TelemetryPanel contact={contact} />, button: /request telemetry/i, spy: () => vi.spyOn(api, 'repeaterTelemetry') },
  { name: 'Owner panel', ui: () => <OwnerPanel contact={contact} />, button: /^request$/i, spy: () => vi.spyOn(api, 'ownerInfo') },
  { name: 'Access list panel', ui: () => <AclPanel contact={contact} />, button: /fetch acl/i, spy: () => vi.spyOn(api, 'repeaterAcl') },
  { name: 'Experiment status card', ui: () => <StatusCard contact={contact} />, button: /request status/i, spy: () => vi.spyOn(api, 'repeaterStatus') },
  { name: 'Experiment telemetry card', ui: () => <TelemetryCard contact={contact} />, button: /request telemetry/i, spy: () => vi.spyOn(api, 'repeaterTelemetry') },
]

describe.each(cases)('$name request button', ({ ui, button, spy }) => {
  it('logs in with the saved password first', async () => {
    const send = spy().mockResolvedValue([] as never)
    wrap(ui())
    await click(button)
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(api.repeaterLogin).toHaveBeenCalledWith(K, { password: '', use_saved: true, save: false })
  })
  it('waits for the transmit allowance, says so, then succeeds', async () => {
    const send = spy().mockRejectedValueOnce(tooMany()).mockResolvedValue([] as never)
    wrap(ui())
    await click(button)
    expect(await screen.findByText(/waiting for the transmit allowance/i)).toBeTruthy()
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByText(/waiting for the transmit allowance/i)).toBeNull())
    expect(screen.queryByText(/too many transmissions/i)).toBeNull()
  })
})
