// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { LogIn } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { api, ApiError } from '../../api/client'
import { qk } from '../../api/queryKeys'
import { Button } from '../../components/Button'
import { Field, Input } from '../../components/Field'
import { Spinner } from '../../components/Spinner'

/**
 * Only same-site relative paths, mirroring the backend's safeReturn. Browsers
 * drop tabs and newlines before parsing a URL and read a backslash as a slash,
 * so any of those can turn a path into another host.
 */
export function safeReturn(p: string | null): string {
  // eslint-disable-next-line no-control-regex
  if (!p || !p.startsWith('/') || p.startsWith('//') || /[\\\x00-\x1f\x7f]/.test(p) || p.startsWith('/login')) return '/'
  return p
}

export default function LoginPage() {
  const [params] = useSearchParams()
  const ret = safeReturn(params.get('return'))
  const urlError = params.get('error')
  const cfg = useQuery({ queryKey: qk.authConfig, queryFn: api.authConfig, retry: 1 })
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api.login(username.trim(), password)
      // Full navigation so every cache and the WebSocket start fresh.
      window.location.assign(ret)
    } catch (err) {
      setError(err instanceof ApiError ? (err.status === 429 ? 'Too many attempts. Wait a minute and try again.' : err.message) : 'Sign-in failed')
      setBusy(false)
    }
  }

  const c = cfg.data
  const noMethods = c && !c.local && !c.oidc
  return (
    <div className="flex min-h-dvh items-center justify-center bg-zinc-950 p-4">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center justify-center gap-2 text-zinc-100">
          <img src="/logo.png" alt="" className="h-14 w-14" />
          <span className="text-xl font-semibold">HopLight</span>
        </div>
        <div className="rounded-lg border border-zinc-800 bg-zinc-900 p-5">
          <h1 className="mb-1 text-base font-semibold text-zinc-100">Sign in</h1>
          <p className="mb-4 text-xs text-zinc-400">MeshCore network console</p>
          {urlError && (
            <p role="alert" className="mb-3 rounded-md border border-red-900/60 bg-red-950/30 px-3 py-2 text-sm text-red-300">
              {urlError}
            </p>
          )}
          {error && (
            <p role="alert" className="mb-3 rounded-md border border-red-900/60 bg-red-950/30 px-3 py-2 text-sm text-red-300">
              {error}
            </p>
          )}
          {cfg.isLoading && <Spinner label="Loading sign-in options" />}
          {cfg.isError && <p className="text-sm text-red-400">Could not reach the server.</p>}
          {c?.oidc && (
            <a
              href={`/auth/oidc/login?return=${encodeURIComponent(ret)}`}
              className="flex h-9 w-full items-center justify-center gap-2 rounded-md bg-emerald-600 text-sm font-medium text-white hover:bg-emerald-500"
            >
              <LogIn className="h-4 w-4" aria-hidden="true" />
              Sign in with SSO
            </a>
          )}
          {c?.oidc && c.local && (
            <div className="my-4 flex items-center gap-3 text-xs text-zinc-500">
              <span className="h-px flex-1 bg-zinc-800" /> or <span className="h-px flex-1 bg-zinc-800" />
            </div>
          )}
          {c?.local && (
            <form onSubmit={submit} className="space-y-3">
              <Field label="Username">
                {(id) => <Input id={id} autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus={!c.oidc} />}
              </Field>
              <Field label="Password">
                {(id) => <Input id={id} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />}
              </Field>
              <Button type="submit" variant={c.oidc ? 'secondary' : 'primary'} className="w-full" loading={busy} disabled={!username || !password}>
                Sign in
              </Button>
            </form>
          )}
          {noMethods && (
            <p className="text-sm text-zinc-400">
              No interactive sign-in method is enabled (auth mode <span className="font-mono">{c.mode}</span>). If HopLight sits behind an authenticating proxy, open it through
              the proxy.
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
