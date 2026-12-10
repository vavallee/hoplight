// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { ReactNode } from 'react'
import { useAuth } from './AuthContext'
import { Spinner } from '../components/Spinner'
import { ApiError } from '../api/client'

/** Blocks rendering until /auth/me resolves. A 401 is handled globally by the
 * API client (redirect to /login), so this only shows progress or errors. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { me, loading, error } = useAuth()
  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center">
        <Spinner label="Loading session" />
      </div>
    )
  }
  if (!me) {
    const msg = error instanceof ApiError ? error.message : 'Could not load your session.'
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-3 text-sm text-zinc-400">
        <p role="alert" className="text-red-400">{msg}</p>
        <a className="text-emerald-400 hover:underline" href="/login">Go to sign in</a>
      </div>
    )
  }
  return <>{children}</>
}
