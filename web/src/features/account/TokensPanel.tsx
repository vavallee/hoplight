// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { KeyRound, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../api/client'
import { qk } from '../../api/queryKeys'
import { ALL_PERMISSIONS, type ApiToken, type CreatedToken, type Permission } from '../../api/types'
import { useAuth } from '../../auth/AuthContext'
import { PERMISSION_LABELS } from '../../auth/permissions'
import { Badge } from '../../components/Badge'
import { Button, IconButton } from '../../components/Button'
import { Card } from '../../components/Card'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { CopyButton } from '../../components/CopyText'
import { EmptyState } from '../../components/EmptyState'
import { ErrorBox } from '../../components/ErrorBox'
import { Checkbox, Field, Input, Select } from '../../components/Field'
import { Modal } from '../../components/Modal'
import { RelativeTime } from '../../components/RelativeTime'
import { LoadingBlock } from '../../components/Spinner'
import { Table, TableContainer, TBody, Td, Th, THead, Tr } from '../../components/Table'
import { useToast } from '../../components/Toast'

function tokenState(t: ApiToken): { label: string; tone: 'emerald' | 'red' | 'amber' } {
  if (t.revoked_at) return { label: 'revoked', tone: 'red' }
  if (t.expires_at && t.expires_at * 1000 < Date.now()) return { label: 'expired', tone: 'amber' }
  return { label: 'active', tone: 'emerald' }
}

const EXPIRY = [
  { v: 30, l: '30 days' },
  { v: 90, l: '90 days' },
  { v: 365, l: '1 year' },
  { v: 0, l: 'Never' },
]

function CreateTokenModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (t: CreatedToken) => void }) {
  const { me } = useAuth()
  const held = ALL_PERMISSIONS.filter((p) => me?.permissions.includes(p))
  const [name, setName] = useState('')
  const [scopes, setScopes] = useState<Permission[]>(['read'])
  const [days, setDays] = useState(90)
  const m = useMutation({
    mutationFn: () => api.createToken(name.trim(), scopes, days),
    onSuccess: (t) => {
      setName('')
      setScopes(['read'])
      onCreated(t)
    },
  })
  const toggle = (p: Permission, on: boolean) => setScopes((s) => (on ? [...s, p] : s.filter((x) => x !== p)))
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Create API token"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={m.isPending} disabled={!name.trim() || scopes.length === 0} onClick={() => m.mutate()}>
            Create token
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Name" hint="What uses this token, e.g. home-assistant.">
          {(id, d) => <Input id={id} aria-describedby={d} maxLength={64} value={name} onChange={(e) => setName(e.target.value)} data-autofocus />}
        </Field>
        <fieldset className="space-y-2">
          <legend className="mb-1 text-xs font-medium text-zinc-300">Scopes</legend>
          <p className="text-xs text-zinc-400">A token never exceeds your own role; you can only grant scopes you hold.</p>
          {held.map((p) => (
            <Checkbox key={p} label={<span className="font-mono text-xs">{p}</span>} hint={PERMISSION_LABELS[p]} checked={scopes.includes(p)} onChange={(v) => toggle(p, v)} />
          ))}
        </fieldset>
        <Field label="Expires">
          {(id) => (
            <Select id={id} value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {EXPIRY.map((x) => (
                <option key={x.v} value={x.v}>
                  {x.l}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <ErrorBox error={m.error} title="Could not create token" />
      </div>
    </Modal>
  )
}

/** API token list + create/revoke. `all` lists every user's tokens (admin). */
export function TokensPanel({ all = false }: { all?: boolean }) {
  const qc = useQueryClient()
  const toast = useToast()
  const { me } = useAuth()
  const q = useQuery({ queryKey: qk.tokens(all), queryFn: () => api.tokens(all) })
  const [creating, setCreating] = useState(false)
  const [created, setCreated] = useState<CreatedToken | null>(null)
  const [revoking, setRevoking] = useState<ApiToken | null>(null)
  const revoke = useMutation({
    mutationFn: (id: number) => api.revokeToken(id),
    onSuccess: () => {
      toast.success('Token revoked')
      void qc.invalidateQueries({ queryKey: ['tokens'] })
    },
    onError: (e) => toast.error('Revoke failed', e),
    onSettled: () => setRevoking(null),
  })
  const viaToken = me?.via === 'token'
  return (
    <Card
      title={all ? 'All API tokens' : 'My API tokens'}
      subtitle="Bearer tokens for scripts and integrations: Authorization: Bearer hl_…"
      flush
      actions={
        <Button size="sm" variant="primary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setCreating(true)} disabled={viaToken} title={viaToken ? 'API tokens cannot mint other tokens' : undefined}>
          New token
        </Button>
      }
    >
      {q.isLoading ? (
        <LoadingBlock />
      ) : q.error ? (
        <div className="p-4">
          <ErrorBox error={q.error} />
        </div>
      ) : !q.data?.length ? (
        <EmptyState icon={<KeyRound className="h-6 w-6" />} title="No API tokens" hint="Create one to call the HopLight API from scripts or home automation." />
      ) : (
        <TableContainer label="API tokens">
          <Table>
            <THead>
              <tr>
                <Th>Name</Th>
                {all && <Th>Owner</Th>}
                <Th>Prefix</Th>
                <Th>Scopes</Th>
                <Th>Created</Th>
                <Th>Last used</Th>
                <Th>Expires</Th>
                <Th>State</Th>
                <Th className="w-10">
                  <span className="sr-only">Actions</span>
                </Th>
              </tr>
            </THead>
            <TBody>
              {q.data.map((t) => {
                const s = tokenState(t)
                return (
                  <Tr key={t.id}>
                    <Td className="font-medium">{t.name}</Td>
                    {all && <Td>{t.username}</Td>}
                    <Td className="font-mono text-xs">{t.prefix}…</Td>
                    <Td>
                      <div className="flex flex-wrap gap-1">
                        {t.scopes.map((sc) => (
                          <Badge key={sc}>{sc}</Badge>
                        ))}
                      </div>
                    </Td>
                    <Td className="text-xs text-zinc-400">
                      <RelativeTime secs={t.created_at} />
                    </Td>
                    <Td className="text-xs text-zinc-400">
                      <RelativeTime secs={t.last_used_at} />
                    </Td>
                    <Td className="text-xs text-zinc-400">{t.expires_at ? <RelativeTime secs={t.expires_at} /> : 'never'}</Td>
                    <Td>
                      <Badge tone={s.tone}>{s.label}</Badge>
                    </Td>
                    <Td>
                      {!t.revoked_at && <IconButton label={`Revoke ${t.name}`} onClick={() => setRevoking(t)} icon={<Trash2 className="h-3.5 w-3.5 text-red-400" />} />}
                    </Td>
                  </Tr>
                )
              })}
            </TBody>
          </Table>
        </TableContainer>
      )}
      <CreateTokenModal
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(t) => {
          setCreating(false)
          setCreated(t)
          void qc.invalidateQueries({ queryKey: ['tokens'] })
        }}
      />
      <Modal open={!!created} onClose={() => setCreated(null)} title="Token created" footer={<Button variant="primary" onClick={() => setCreated(null)}>Done</Button>}>
        {created && (
          <div className="space-y-3 text-sm">
            <p className="text-amber-400">Copy this token now. It is shown only once and cannot be recovered.</p>
            <div className="flex items-center gap-2 rounded-md border border-zinc-700 bg-zinc-950 p-2">
              <code className="min-w-0 flex-1 font-mono text-xs break-all text-zinc-100">{created.token}</code>
              <CopyButton value={created.token} />
            </div>
            <p className="text-xs text-zinc-400">Scopes: {created.scopes.join(', ')}</p>
          </div>
        )}
      </Modal>
      <ConfirmDialog
        open={!!revoking}
        title="Revoke token"
        body={
          <>
            Revoke <strong>{revoking?.name}</strong>? Anything using it stops working immediately.
          </>
        }
        confirmLabel="Revoke"
        danger
        busy={revoke.isPending}
        onConfirm={() => revoking && revoke.mutate(revoking.id)}
        onCancel={() => setRevoking(null)}
      />
    </Card>
  )
}
