// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, setCsrfToken } from '../api/client'
import { qk } from '../api/queryKeys'
import type { Me, Permission } from '../api/types'
import { wsClient } from '../api/ws'

export interface AuthValue {
  me: Me | undefined
  loading: boolean
  error: unknown
  can: (perm: Permission) => boolean
  logout: () => Promise<void>
}

const AuthCtx = createContext<AuthValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient()
  const { data, isLoading, error } = useQuery({
    queryKey: qk.me,
    queryFn: async () => {
      const me = await api.me()
      setCsrfToken(me.csrf_token)
      return me
    },
    staleTime: 5 * 60_000,
    retry: false,
  })

  const perms = useMemo(() => new Set(data?.permissions ?? []), [data])
  const can = useCallback((p: Permission) => perms.has(p), [perms])

  const logout = useCallback(async () => {
    let idp: string | undefined
    try {
      idp = (await api.logout()).idp_logout_url
    } catch {
      // session already gone
    }
    setCsrfToken(undefined)
    wsClient.stop()
    qc.clear()
    window.location.assign(idp && /^https?:\/\//.test(idp) ? idp : '/login')
  }, [qc])

  const value = useMemo<AuthValue>(() => ({ me: data, loading: isLoading, error, can, logout }), [data, isLoading, error, can, logout])
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>
}

export function useAuth(): AuthValue {
  const v = useContext(AuthCtx)
  if (!v) throw new Error('useAuth outside AuthProvider')
  return v
}

/** Convenience: `const can = useCan(); can('radio:config')`. */
export function useCan() {
  return useAuth().can
}

/** Static provider for tests and storybook-style rendering. */
export function StaticAuthProvider({ permissions, children, me }: { permissions: Permission[]; children: ReactNode; me?: Partial<Me> }) {
  const set = new Set(permissions)
  const value: AuthValue = {
    me: {
      user: { id: 1, username: 'test', email: '', display_name: '', source: 'local', role: 'admin', disabled: false, created_at: 0, last_login_at: 0 },
      via: 'session',
      permissions,
      map: { tile_url: 'https://tiles.example/{z}/{x}/{y}.png', attribution: 'Example tiles' },
      ...me,
    },
    loading: false,
    error: null,
    can: (p) => set.has(p),
    logout: async () => {},
  }
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>
}
