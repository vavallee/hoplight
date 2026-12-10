// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { Plus, Trash2, UserCog } from 'lucide-react'
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '../../api/client'
import { qk } from '../../api/queryKeys'
import type { Role, User } from '../../api/types'
import { useAuth } from '../../auth/AuthContext'
import { Badge } from '../../components/Badge'
import { Button, IconButton } from '../../components/Button'
import { Card } from '../../components/Card'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { ErrorBox } from '../../components/ErrorBox'
import { Checkbox, Field, Input, Select } from '../../components/Field'
import { Modal } from '../../components/Modal'
import { RelativeTime } from '../../components/RelativeTime'
import { LoadingBlock } from '../../components/Spinner'
import { Table, TableContainer, TBody, Td, Th, THead, Tr } from '../../components/Table'
import { useToast } from '../../components/Toast'

const ROLES: { v: Role; hint: string }[] = [
  { v: 'viewer', hint: 'read' },
  { v: 'operator', hint: 'read, send messages, diagnose' },
  { v: 'admin', hint: 'everything' },
]

function CreateUserModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState<Role>('viewer')
  const m = useMutation({
    mutationFn: () => api.createUser(username.trim(), password, role),
    onSuccess: (u) => {
      toast.success(`User ${u.username} created`)
      setUsername('')
      setPassword('')
      void qc.invalidateQueries({ queryKey: qk.users })
      onClose()
    },
  })
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Create local user"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={m.isPending} disabled={!username.trim() || !password} onClick={() => m.mutate()}>
            Create
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Username" hint="1-64 characters, no whitespace.">
          {(id, d) => <Input id={id} aria-describedby={d} value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="off" data-autofocus />}
        </Field>
        <Field label="Initial password">{(id) => <Input id={id} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />}</Field>
        <Field label="Role">
          {(id) => (
            <Select id={id} value={role} onChange={(e) => setRole(e.target.value as Role)}>
              {ROLES.map((r) => (
                <option key={r.v} value={r.v}>
                  {r.v} ({r.hint})
                </option>
              ))}
            </Select>
          )}
        </Field>
        <ErrorBox error={m.error} title="Could not create user" />
      </div>
    </Modal>
  )
}

function EditUserModal({ user, onClose }: { user: User | null; onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [role, setRole] = useState<Role>(user?.role ?? 'viewer')
  const [disabled, setDisabled] = useState(user?.disabled ?? false)
  const [password, setPassword] = useState('')
  const m = useMutation({
    mutationFn: () => {
      if (!user) throw new Error('no user')
      const patch: { role?: Role; disabled?: boolean; password?: string } = {}
      if (role !== user.role) patch.role = role
      if (disabled !== user.disabled) patch.disabled = disabled
      if (password) patch.password = password
      return api.updateUser(user.id, patch)
    },
    onSuccess: () => {
      toast.success('User updated')
      void qc.invalidateQueries({ queryKey: qk.users })
      onClose()
    },
  })
  if (!user) return null
  const external = user.source !== 'local'
  return (
    <Modal
      open
      onClose={onClose}
      title={`Edit ${user.username}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={m.isPending} onClick={() => m.mutate()}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Role" hint={external ? `Roles of ${user.source} users come from identity-provider groups.` : undefined}>
          {(id, d) => (
            <Select id={id} aria-describedby={d} value={role} disabled={external} onChange={(e) => setRole(e.target.value as Role)}>
              {ROLES.map((r) => (
                <option key={r.v} value={r.v}>
                  {r.v} ({r.hint})
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Checkbox label="Disabled" hint="Disabled users cannot sign in; open sessions are closed within a minute." checked={disabled} onChange={setDisabled} />
        {!external && (
          <Field label="Reset password" hint="Leave blank to keep the current password.">
            {(id, d) => <Input id={id} aria-describedby={d} type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />}
          </Field>
        )}
        <ErrorBox error={m.error} title="Update failed" />
      </div>
    </Modal>
  )
}

export function UsersPanel() {
  const qc = useQueryClient()
  const toast = useToast()
  const { me } = useAuth()
  const q = useQuery({ queryKey: qk.users, queryFn: api.users })
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<User | null>(null)
  const [deleting, setDeleting] = useState<User | null>(null)
  const del = useMutation({
    mutationFn: (id: number) => api.deleteUser(id),
    onSuccess: () => {
      toast.success('User deleted')
      void qc.invalidateQueries({ queryKey: qk.users })
    },
    onError: (e) => toast.error('Delete failed', e),
    onSettled: () => setDeleting(null),
  })
  return (
    <Card
      title="Users"
      flush
      actions={
        <Button size="sm" variant="primary" icon={<Plus className="h-3.5 w-3.5" />} onClick={() => setCreating(true)}>
          New user
        </Button>
      }
    >
      {q.isLoading ? (
        <LoadingBlock />
      ) : q.error ? (
        <div className="p-4">
          <ErrorBox error={q.error} />
        </div>
      ) : (
        <TableContainer label="Users">
          <Table>
            <THead>
              <tr>
                <Th>Username</Th>
                <Th>Name / email</Th>
                <Th>Source</Th>
                <Th>Role</Th>
                <Th>Status</Th>
                <Th>Created</Th>
                <Th>Last login</Th>
                <Th className="w-20">
                  <span className="sr-only">Actions</span>
                </Th>
              </tr>
            </THead>
            <TBody>
              {q.data?.map((u) => (
                <Tr key={u.id}>
                  <Td className="font-medium">
                    {u.username}
                    {u.id === me?.user.id && <span className="ml-1 text-xs text-zinc-500">(you)</span>}
                  </Td>
                  <Td className="text-xs text-zinc-400">{[u.display_name, u.email].filter(Boolean).join(' · ') || '—'}</Td>
                  <Td className="text-xs">{u.source}</Td>
                  <Td>
                    <Badge tone={u.role === 'admin' ? 'violet' : u.role === 'operator' ? 'sky' : 'neutral'}>{u.role}</Badge>
                  </Td>
                  <Td>{u.disabled ? <Badge tone="red">disabled</Badge> : <Badge tone="emerald">active</Badge>}</Td>
                  <Td className="text-xs text-zinc-400">
                    <RelativeTime secs={u.created_at} />
                  </Td>
                  <Td className="text-xs text-zinc-400">
                    <RelativeTime secs={u.last_login_at} />
                  </Td>
                  <Td>
                    <div className="flex justify-end gap-1">
                      <IconButton label={`Edit ${u.username}`} onClick={() => setEditing(u)} icon={<UserCog className="h-3.5 w-3.5" />} />
                      {u.id !== me?.user.id && <IconButton label={`Delete ${u.username}`} onClick={() => setDeleting(u)} icon={<Trash2 className="h-3.5 w-3.5 text-red-400" />} />}
                    </div>
                  </Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </TableContainer>
      )}
      <CreateUserModal open={creating} onClose={() => setCreating(false)} />
      {editing && <EditUserModal key={editing.id} user={editing} onClose={() => setEditing(null)} />}
      <ConfirmDialog
        open={!!deleting}
        title="Delete user"
        body={
          <>
            Delete <strong>{deleting?.username}</strong>? Their sessions and API tokens are removed. This cannot be undone.
          </>
        }
        typeToConfirm={deleting?.username}
        confirmLabel="Delete user"
        danger
        busy={del.isPending}
        onConfirm={() => deleting && del.mutate(deleting.id)}
        onCancel={() => setDeleting(null)}
      />
    </Card>
  )
}
