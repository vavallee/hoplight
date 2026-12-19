// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useState, type FormEvent } from 'react'
import { useMutation } from '@tanstack/react-query'
import { api } from '../../api/client'
import { useAuth } from '../../auth/AuthContext'
import { Badge } from '../../components/Badge'
import { Button } from '../../components/Button'
import { Card } from '../../components/Card'
import { ErrorBox } from '../../components/ErrorBox'
import { Field, Input, Select } from '../../components/Field'
import { KeyValueList } from '../../components/KeyValue'
import { PageHeader } from '../../components/PageHeader'
import { RelativeTime } from '../../components/RelativeTime'
import { useToast } from '../../components/Toast'
import type { UnitSystem } from '../../lib/format'
import { useUnits } from '../../lib/units'
import { TokensPanel } from './TokensPanel'

function PasswordCard() {
  const toast = useToast()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const m = useMutation({
    mutationFn: () => api.changePassword(current, next),
    onSuccess: () => {
      setCurrent('')
      setNext('')
      setConfirm('')
      toast.success('Password changed', 'Other sessions were signed out.')
    },
  })
  const mismatch = confirm !== '' && confirm !== next
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!mismatch) m.mutate()
  }
  return (
    <Card title="Change password">
      <form onSubmit={submit} className="max-w-sm space-y-3">
        <Field label="Current password">{(id) => <Input id={id} type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} required />}</Field>
        <Field label="New password" hint="Changing it signs out every other session.">
          {(id, d) => <Input id={id} aria-describedby={d} type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required />}
        </Field>
        <Field label="Confirm new password" error={mismatch ? 'Passwords do not match' : undefined}>
          {(id, d) => <Input id={id} aria-describedby={d} type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required />}
        </Field>
        <ErrorBox error={m.error} title="Password not changed" />
        <Button type="submit" variant="primary" loading={m.isPending} disabled={!current || !next || mismatch}>
          Change password
        </Button>
      </form>
    </Card>
  )
}

function DisplayCard() {
  const [units, setUnits] = useUnits()
  return (
    <Card title="Display">
      <div className="max-w-sm">
        <Field label="Units" hint="Distances and temperatures. Remembered in this browser.">
          {(id, d) => (
            <Select id={id} aria-describedby={d} value={units} onChange={(e) => setUnits(e.target.value as UnitSystem)}>
              <option value="metric">Metric (km, °C)</option>
              <option value="imperial">Imperial (mi, °F)</option>
            </Select>
          )}
        </Field>
      </div>
    </Card>
  )
}

export default function AccountPage() {
  const { me } = useAuth()
  const u = me?.user
  return (
    <div className="space-y-4">
      <PageHeader title="Account" subtitle="Your profile, password and API tokens" />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Profile">
          <KeyValueList
            items={[
              { k: 'Username', v: u?.username },
              { k: 'Display name', v: u?.display_name || '—' },
              { k: 'Email', v: u?.email || '—' },
              { k: 'Role', v: <Badge tone="emerald">{u?.role}</Badge> },
              { k: 'Account source', v: u?.source },
              { k: 'Signed in via', v: me?.via },
              { k: 'Last login', v: <RelativeTime secs={u?.last_login_at} /> },
              {
                k: 'Permissions',
                v: (
                  <span className="flex flex-wrap justify-end gap-1">
                    {me?.permissions.map((p) => (
                      <Badge key={p}>{p}</Badge>
                    ))}
                  </span>
                ),
              },
            ]}
          />
        </Card>
        {u?.source === 'local' && me?.via === 'session' ? (
          <PasswordCard />
        ) : (
          <Card title="Password">
            <p className="text-sm text-zinc-400">
              {u?.source === 'local' ? 'Sign in with your password to change it.' : `Your account is managed by your identity provider (${u?.source}); change your password there.`}
            </p>
          </Card>
        )}
      </div>
      <DisplayCard />
      <TokensPanel />
    </div>
  )
}
