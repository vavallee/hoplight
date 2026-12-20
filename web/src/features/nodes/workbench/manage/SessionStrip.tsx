// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { KeyRound, LogIn } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../../api/client'
import { qk } from '../../../../api/queryKeys'
import type { Contact } from '../../../../api/types'
import { useCan } from '../../../../auth/AuthContext'
import { missingPermissionText } from '../../../../auth/permissions'
import { Badge } from '../../../../components/Badge'
import { Button } from '../../../../components/Button'
import { ErrorBox } from '../../../../components/ErrorBox'
import { Checkbox, Input } from '../../../../components/Field'
import { useToast } from '../../../../components/Toast'
import { useNow } from '../../../../components/RelativeTime'
import { utf8ByteLength } from '../../../../lib/bytes'
import { decodePermissions } from './acl'
import { clearSession, describeSession, saveLogin, useStoredSession } from './session'
import { requestKey } from '../useInFlight'

/**
 * The repeater session as one strip: who is logged in, since when, and the two actions.
 * The record lives in sessionStorage (see session.ts); nothing here re-checks it with a packet.
 */
export function SessionStrip({ contact }: { contact: Contact }) {
  const key = contact.public_key
  const can = useCan()
  const allowed = can('repeater:admin')
  const qc = useQueryClient()
  const toast = useToast()
  const rec = useStoredSession(key)
  const now = useNow()
  const [open, setOpen] = useState(false)
  const [password, setPassword] = useState('')
  const [useSaved, setUseSaved] = useState(contact.has_saved_password)
  const [save, setSave] = useState(false)
  const d = describeSession(rec, now)
  const showForm = open || rec === null || rec.status === 'rejected'

  const login = useMutation({
    mutationKey: requestKey(key, 'login'),
    mutationFn: () => api.repeaterLogin(key, { password: useSaved ? '' : password, use_saved: useSaved, save: !useSaved && save }),
    onSuccess: (r) => {
      saveLogin(key, r)
      setPassword('')
      setOpen(false)
      if (r.ok) toast.success('Logged in', `${contact.name}: ${r.role}`)
      else toast.error('Login rejected', 'Wrong password or not permitted')
      void qc.invalidateQueries({ queryKey: qk.contact(key) })
    },
  })
  const forget = useMutation({
    mutationFn: () => api.forgetPassword(key),
    onSuccess: () => {
      setUseSaved(false)
      toast.success('Saved password removed')
      void qc.invalidateQueries({ queryKey: qk.contact(key) })
    },
    onError: (e) => toast.error('Could not remove password', e),
  })
  const tooLong = utf8ByteLength(password) > 15
  const ready = allowed && (useSaved ? contact.has_saved_password : password.length > 0 && !tooLong)
  const deny = allowed ? undefined : missingPermissionText('repeater:admin')

  return (
    <section aria-label="Repeater session" className="rounded-lg border border-zinc-800 bg-zinc-900 px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Badge tone={d.tone === 'ok' ? 'emerald' : d.tone === 'warn' ? 'amber' : 'neutral'}>{d.tone === 'ok' ? 'Session active' : d.tone === 'warn' ? 'Session problem' : 'No session'}</Badge>
        <p className="min-w-0 flex-1 text-sm text-zinc-200" role="status">
          <span className="font-medium">{d.label}</span>
          <span className="text-zinc-400">{`: ${d.detail}`}</span>
          {rec?.status === 'active' && (
            <span className="block text-xs text-zinc-400 sm:inline sm:before:content-['_·_']" title={decodePermissions(rec.permissions).text}>
              {decodePermissions(rec.permissions).text}
            </span>
          )}
        </p>
        <div className="flex flex-wrap gap-2">
          {!showForm && (
            <Button size="sm" variant="ghost" icon={<LogIn className="h-3.5 w-3.5" />} onClick={() => setOpen(true)}>
              Log in again
            </Button>
          )}
          {contact.has_saved_password && (
            <Button size="sm" variant="ghost" icon={<KeyRound className="h-3.5 w-3.5" />} loading={forget.isPending} disabled={!allowed} title={deny} onClick={() => forget.mutate()}>
              Forget saved password
            </Button>
          )}
          {rec && (
            <Button size="sm" variant="ghost" onClick={() => clearSession(key)} title="Forget this session here; the repeater keeps its own until it expires">
              Clear session
            </Button>
          )}
        </div>
      </div>
      {contact.has_saved_password && rec === null && <p className="mt-1 text-xs text-zinc-400">A password is saved. HopLight logs in with it before the first command, at the pace of the transmit queue.</p>}
      {showForm && (
        <form
          className="mt-3 grid gap-3 border-t border-zinc-800 pt-3 sm:grid-cols-[minmax(0,16rem)_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault()
            if (ready) login.mutate()
          }}
        >
          <div className="space-y-2">
            <Checkbox label="Use saved password" hint={contact.has_saved_password ? 'Stored encrypted in HopLight' : 'No password saved for this node'} checked={useSaved} onChange={setUseSaved} disabled={!contact.has_saved_password || !allowed} />
            {!useSaved && (
              <div>
                <label htmlFor="mg-pw" className="mb-1 block text-xs font-medium text-zinc-300">
                  Password
                </label>
                <Input id="mg-pw" type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} disabled={!allowed} title={deny} aria-invalid={tooLong} aria-describedby={tooLong ? 'mg-pw-err' : undefined} />
                {tooLong && (
                  <p id="mg-pw-err" className="mt-1 text-xs text-red-400">
                    MeshCore passwords are at most 15 bytes.
                  </p>
                )}
                <div className="mt-2">
                  <Checkbox label="Save password after a successful login" checked={save} onChange={setSave} disabled={!allowed} />
                </div>
              </div>
            )}
          </div>
          <div className="flex gap-2">
            <Button type="submit" variant="primary" size="sm" icon={<LogIn className="h-3.5 w-3.5" />} disabled={!ready} loading={login.isPending} title={deny}>
              Log in
            </Button>
            {open && rec?.status !== 'rejected' && (
              <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>
                Cancel
              </Button>
            )}
          </div>
          <div className="sm:col-span-2">
            <ErrorBox error={login.error} title="Login failed" />
          </div>
        </form>
      )}
    </section>
  )
}
