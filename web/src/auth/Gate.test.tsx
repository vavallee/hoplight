// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { StaticAuthProvider } from './AuthContext'
import { Gate } from './Gate'
import type { Permission } from '../api/types'

function renderWith(perms: Permission[], ui: React.ReactNode) {
  return render(<StaticAuthProvider permissions={perms}>{ui}</StaticAuthProvider>)
}

describe('Gate', () => {
  it('renders children when the permission is held', () => {
    renderWith(['read', 'radio:config'], <Gate perm="radio:config"><button type="button">Reboot</button></Gate>)
    const b = screen.getByRole('button', { name: 'Reboot' })
    expect(b).toBeEnabled()
    expect(b).not.toHaveAttribute('title')
  })

  it('hides children by default when the permission is missing', () => {
    renderWith(['read'], <Gate perm="admin"><button type="button">Users</button></Gate>)
    expect(screen.queryByRole('button', { name: 'Users' })).toBeNull()
  })

  it('renders a fallback in hide mode', () => {
    renderWith(['read'], <Gate perm="admin" fallback={<span>no access</span>}><button type="button">Users</button></Gate>)
    expect(screen.getByText('no access')).toBeInTheDocument()
  })

  it('disables the control with an explanatory tooltip in disable mode', () => {
    renderWith(['read'], <Gate perm="network:diagnose" mode="disable"><button type="button">Trace</button></Gate>)
    const b = screen.getByRole('button', { name: 'Trace' })
    expect(b).toBeDisabled()
    expect(b).toHaveAttribute('title', 'Requires the "network:diagnose" permission')
    expect(b).toHaveAttribute('aria-disabled', 'true')
  })

  it('does not grant through role names, only explicit permissions', () => {
    renderWith(['read', 'messages:send'], <Gate perm="radio:secrets" mode="disable"><button type="button">Export key</button></Gate>)
    expect(screen.getByRole('button', { name: 'Export key' })).toBeDisabled()
  })
})
