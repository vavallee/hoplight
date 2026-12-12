// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { KeyRound, LogIn } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../api/client'
import { qk } from '../../../api/queryKeys'
import type { Contact, LoginResult } from '../../../api/types'
import { useCan } from '../../../auth/AuthContext'
import { Gate } from '../../../auth/Gate'
import { missingPermissionText } from '../../../auth/permissions'
import { Badge } from '../../../components/Badge'
import { Button } from '../../../components/Button'
import { Card } from '../../../components/Card'
import { ErrorBox } from '../../../components/ErrorBox'
import { Checkbox, Input } from '../../../components/Field'
import { KeyValueList } from '../../../components/KeyValue'
import { useToast } from '../../../components/Toast'
import { absoluteTime } from '../../../lib/format'
import { utf8ByteLength } from '../../../lib/bytes'

export function LoginCard({ contact, result, onResult }: { contact: Contact; result: LoginResult | null; onResult: (r: LoginResult) => void }) {
  const can = useCan()
  const allowed = can('repeater:admin')
  const qc = useQueryClient()
  const toast = useToast()
  const [password, setPassword] = useState('')
  const [useSaved, setUseSaved] = useState(contact.has_saved_password)
  const [save, setSave] = useState(false)
  // After a successful login the form folds away; "Log in again" reopens it.
  const [again, setAgain] = useState(false)
  const showForm = !result?.ok || again
  const login = useMutation({
    mutationFn: () => api.repeaterLogin(contact.public_key, { password: useSaved ? '' : password, use_saved: useSaved, save: !useSaved && save }),
    onSuccess: (r) => {
      onResult(r)
      setPassword('')
      setAgain(false)
      if (r.ok) toast.success('Logged in', `${contact.name}: ${r.role}`)
      else toast.error('Login rejected', 'Wrong password or not permitted')
      void qc.invalidateQueries({ queryKey: qk.contact(contact.public_key) })
    },
  })
  const forget = useMutation({
    mutationFn: () => api.forgetPassword(contact.public_key),
    onSuccess: () => {
      setUseSaved(false)
      toast.success('Saved password removed')
      void qc.invalidateQueries({ queryKey: qk.contact(contact.public_key) })
    },
    onError: (e) => toast.error('Could not remove password', e),
  })
  const tooLong = utf8ByteLength(password) > 15
  const ready = allowed && (useSaved ? contact.has_saved_password : password.length > 0 && !tooLong)
  const deny = allowed ? undefined : missingPermissionText('repeater:admin')
  return (
    <Card
      title="Admin login"
      subtitle={result?.ok && !again ? 'The repeater accepted this login; it expires on the repeater after a while' : 'Required before status, ACL and CLI on most repeaters'}
      actions={result ? <Badge tone={result.ok ? 'emerald' : 'red'}>{result.ok ? `logged in · ${result.role}` : 'rejected'}</Badge> : undefined}
    >
      {!showForm && (
        <div className="mb-3 flex justify-end">
          <Button size="sm" variant="ghost" icon={<LogIn className="h-3.5 w-3.5" />} onClick={() => setAgain(true)}>
            Log in again
          </Button>
        </div>
      )}
      <form
        hidden={!showForm}
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (ready) login.mutate()
        }}
      >
        <Checkbox
          label="Use saved password"
          hint={contact.has_saved_password ? 'Stored encrypted in HopLight' : 'No password saved for this node'}
          checked={useSaved}
          onChange={setUseSaved}
          disabled={!contact.has_saved_password || !allowed}
        />
        {!useSaved && (
          <>
            <div>
              <label htmlFor="rpt-pw" className="mb-1 block text-xs font-medium text-zinc-300">
                Password
              </label>
              <Input
                id="rpt-pw"
                type="password"
                autoComplete="off"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={!allowed}
                title={deny}
                aria-invalid={tooLong}
              />
              {tooLong && <p className="mt-1 text-xs text-red-400">MeshCore passwords are at most 15 bytes.</p>}
            </div>
            <Checkbox label="Save password after a successful login" checked={save} onChange={setSave} disabled={!allowed} />
          </>
        )}
        <ErrorBox error={login.error} title="Login failed" />
        <div className="flex flex-wrap justify-between gap-2">
          {contact.has_saved_password ? (
            <Gate perm="repeater:admin" mode="disable">
              <Button size="sm" variant="ghost" icon={<KeyRound className="h-3.5 w-3.5" />} loading={forget.isPending} onClick={() => forget.mutate()}>
                Forget saved password
              </Button>
            </Gate>
          ) : (
            <span />
          )}
          <Button type="submit" variant="primary" size="sm" icon={<LogIn className="h-3.5 w-3.5" />} disabled={!ready} loading={login.isPending} title={deny}>
            Log in
          </Button>
        </div>
      </form>
      {result?.ok && (
        <KeyValueList
          items={[
            { k: 'Role', v: result.role },
            { k: 'Admin', v: result.admin ? 'yes' : 'no' },
            { k: 'Permissions', v: <span className="font-mono">0x{result.permissions.toString(16)}</span> },
            { k: 'Firmware level', v: result.firmware_level },
            { k: 'Node clock', v: result.server_time ? absoluteTime(result.server_time * 1000) : '—' },
          ]}
        />
      )}
    </Card>
  )
}
