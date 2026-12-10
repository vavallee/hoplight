// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Eye, EyeOff, Hash, MessageSquare, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { api } from '../../api/client'
import { useChannels } from '../../api/hooks'
import { qk } from '../../api/queryKeys'
import type { Channel } from '../../api/types'
import { Gate } from '../../auth/Gate'
import { Badge } from '../../components/Badge'
import { Button, IconButton } from '../../components/Button'
import { Card } from '../../components/Card'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { KeyPrefix } from '../../components/CopyText'
import { EmptyState } from '../../components/EmptyState'
import { ErrorBox } from '../../components/ErrorBox'
import { Field, Input, Switch } from '../../components/Field'
import { Modal } from '../../components/Modal'
import { PageHeader } from '../../components/PageHeader'
import { LoadingBlock } from '../../components/Spinner'
import { Table, TableContainer, TBody, Td, Th, THead, Tr } from '../../components/Table'
import { useToast } from '../../components/Toast'
import { utf8ByteLength } from '../../lib/bytes'
import { cleanHex } from '../../lib/hexdump'

function hashHex(h: number): string {
  return (h & 0xff).toString(16).padStart(2, '0')
}

function AddChannelModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [name, setName] = useState('')
  const [secret, setSecret] = useState('')
  const trimmed = name.trim()
  const sec = cleanHex(secret)
  const hashtag = trimmed.startsWith('#')
  const nameErr = trimmed && utf8ByteLength(trimmed) > 31 ? 'Channel names are at most 31 bytes' : undefined
  const secErr =
    sec && !/^[0-9a-f]{32}$/.test(sec)
      ? 'Secret must be 32 hex characters (16 bytes)'
      : !sec && trimmed && !hashtag
        ? 'Give a secret, or use a #hashtag name to derive the public hashtag key'
        : undefined
  const add = useMutation({
    mutationFn: () => api.addChannel(trimmed, sec),
    onSuccess: (ch) => {
      qc.setQueryData<Channel[]>(qk.channels, (old) => (old ? [...old.filter((c) => c.id !== ch.id), ch] : old))
      void qc.invalidateQueries({ queryKey: qk.channels })
      toast.success('Channel added', ch.radio_index === null ? 'Stored, but not loaded on the radio (no free slot or radio offline).' : `Loaded in radio slot ${ch.radio_index}.`)
      setName('')
      setSecret('')
      onClose()
    },
  })
  const close = () => {
    add.reset()
    onClose()
  }
  return (
    <Modal
      open={open}
      onClose={close}
      title="Add channel"
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button variant="primary" loading={add.isPending} disabled={!trimmed || !!nameErr || !!secErr} onClick={() => add.mutate()}>
            Add channel
          </Button>
        </>
      }
    >
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (trimmed && !nameErr && !secErr) add.mutate()
        }}
      >
        <Field label="Name" error={nameErr} hint="Use #name with an empty secret for a public hashtag channel.">
          {(id, d) => <Input id={id} aria-describedby={d} value={name} onChange={(e) => setName(e.target.value)} placeholder="#meshnet or Ops" data-autofocus autoComplete="off" />}
        </Field>
        <Field label="Secret (hex)" error={secErr} hint={hashtag && !sec ? 'Leave empty to derive the key from the hashtag.' : '16-byte pre-shared key as 32 hex characters.'}>
          {(id, d) => (
            <Input id={id} aria-describedby={d} value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={hashtag ? '(derived from hashtag)' : '32 hex characters'} className="font-mono" autoComplete="off" spellCheck={false} />
          )}
        </Field>
        <ErrorBox error={add.error} title="Could not add channel" />
        <button type="submit" hidden />
      </form>
    </Modal>
  )
}

export default function ChannelsPage() {
  const qc = useQueryClient()
  const toast = useToast()
  const { data, isLoading, error } = useChannels()
  const [adding, setAdding] = useState(false)
  const [toDelete, setToDelete] = useState<Channel | null>(null)
  const [revealAsk, setRevealAsk] = useState(false)
  // Revealed secrets live only in this component; never in the shared cache.
  const [revealed, setRevealed] = useState<Map<number, string> | null>(null)

  const mute = useMutation({
    mutationFn: ({ id, muted }: { id: number; muted: boolean }) => api.patchChannel(id, { muted }),
    onSuccess: (ch) => qc.setQueryData<Channel[]>(qk.channels, (old) => old?.map((c) => (c.id === ch.id ? { ...ch, secret: c.secret } : c))),
    onError: (e) => toast.error('Could not change mute', e),
  })
  const del = useMutation({
    mutationFn: (id: number) => api.deleteChannel(id),
    onSuccess: (_v, id) => {
      qc.setQueryData<Channel[]>(qk.channels, (old) => old?.filter((c) => c.id !== id))
      toast.success('Channel deleted')
      setToDelete(null)
    },
    onError: (e) => {
      toast.error('Could not delete channel', e)
      setToDelete(null)
    },
  })
  const reveal = useMutation({
    mutationFn: () => api.channels(true),
    onSuccess: (list) => {
      setRevealed(new Map(list.filter((c) => c.secret).map((c) => [c.id, c.secret as string])))
      setRevealAsk(false)
    },
    onError: (e) => {
      toast.error('Could not reveal secrets', e)
      setRevealAsk(false)
    },
  })

  const channels = [...(data ?? [])].sort((a, b) => (a.radio_index ?? 999) - (b.radio_index ?? 999) || a.name.localeCompare(b.name))

  return (
    <div className="space-y-4">
      <PageHeader
        title="Channels"
        subtitle="Group channels known to HopLight and loaded into the companion's channel slots."
        actions={
          <>
            {revealed ? (
              <Button icon={<EyeOff className="h-4 w-4" />} onClick={() => setRevealed(null)}>
                Hide secrets
              </Button>
            ) : (
              <Gate perm="radio:secrets" mode="disable">
                <Button icon={<Eye className="h-4 w-4" />} onClick={() => setRevealAsk(true)}>
                  Reveal secrets
                </Button>
              </Gate>
            )}
            <Gate perm="radio:config" mode="disable">
              <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setAdding(true)}>
                Add channel
              </Button>
            </Gate>
          </>
        }
      />
      <Card flush>
        {isLoading ? (
          <LoadingBlock />
        ) : error ? (
          <div className="p-4">
            <ErrorBox error={error} title="Could not load channels" />
          </div>
        ) : channels.length === 0 ? (
          <EmptyState icon={<Hash className="h-8 w-8" />} title="No channels" hint="Add a channel with a shared secret, or a #hashtag channel." />
        ) : (
          <TableContainer label="Channels">
            <Table>
              <THead>
                <tr>
                  <Th>Name</Th>
                  <Th>Slot</Th>
                  <Th>Hash</Th>
                  <Th>Flags</Th>
                  <Th className="hidden md:table-cell">Flood scope</Th>
                  <Th>Secret</Th>
                  <Th>Muted</Th>
                  <Th className="text-right">Actions</Th>
                </tr>
              </THead>
              <TBody>
                {channels.map((c) => {
                  const secret = revealed?.get(c.id) ?? c.secret
                  return (
                    <Tr key={c.id}>
                      <Td className="font-medium text-zinc-100">
                        <span className="break-all">{c.name}</span>
                      </Td>
                      <Td className="font-mono text-xs">{c.radio_index ?? <span className="text-amber-400" title="Not loaded on the radio">—</span>}</Td>
                      <Td className="font-mono text-xs">{hashHex(c.hash)}</Td>
                      <Td>
                        <span className="flex flex-wrap gap-1">
                          {c.public && <Badge tone="sky">public</Badge>}
                          {c.name.startsWith('#') && !c.public && <Badge tone="violet">hashtag</Badge>}
                          {c.radio_index === null && <Badge tone="amber">not on radio</Badge>}
                        </span>
                      </Td>
                      <Td className="hidden font-mono text-xs md:table-cell">{c.flood_scope || <span className="text-zinc-500">—</span>}</Td>
                      <Td>{secret ? <KeyPrefix value={secret} chars={revealed ? 32 : 8} /> : <span className="text-xs text-zinc-500">hidden</span>}</Td>
                      <Td>
                        <Gate perm="messages:send" mode="disable">
                          <Switch checked={c.muted} label={`Mute ${c.name}`} disabled={mute.isPending} onChange={(v) => mute.mutate({ id: c.id, muted: v })} />
                        </Gate>
                      </Td>
                      <Td className="text-right">
                        <span className="inline-flex items-center gap-1">
                          <Link to={`/messages/ch:${c.id}`} className="inline-flex h-7 w-7 items-center justify-center rounded-md text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100" aria-label={`Open ${c.name} in Messages`} title="Open in Messages">
                            <MessageSquare className="h-4 w-4" />
                          </Link>
                          <Gate perm="radio:config" mode="disable">
                            <IconButton label={`Delete ${c.name}`} onClick={() => setToDelete(c)} disabled={c.public} title={c.public ? 'The public channel cannot be deleted' : `Delete ${c.name}`}>
                              <Trash2 className="h-4 w-4 text-red-400" />
                            </IconButton>
                          </Gate>
                        </span>
                      </Td>
                    </Tr>
                  )
                })}
              </TBody>
            </Table>
          </TableContainer>
        )}
      </Card>
      <p className="text-xs text-zinc-500">
        Hash is the 1-byte channel identifier carried in GRP_TXT packets; channels sharing a hash are tried in turn when decrypting.
      </p>

      <AddChannelModal open={adding} onClose={() => setAdding(false)} />
      <ConfirmDialog
        open={!!toDelete}
        danger
        title="Delete channel"
        body={
          <>
            Delete <span className="font-medium text-zinc-100">{toDelete?.name}</span>? It is removed from HopLight and its radio slot is cleared. Message history is kept.
          </>
        }
        confirmLabel="Delete"
        busy={del.isPending}
        onConfirm={() => toDelete && del.mutate(toDelete.id)}
        onCancel={() => setToDelete(null)}
      />
      <ConfirmDialog
        open={revealAsk}
        title="Reveal channel secrets"
        body="Channel secrets let anyone read and post to these channels. Revealing them is recorded in the audit log. They are shown only on this page and are not cached."
        confirmLabel="Reveal"
        busy={reveal.isPending}
        onConfirm={() => reveal.mutate()}
        onCancel={() => setRevealAsk(false)}
      />
    </div>
  )
}
