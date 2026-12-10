// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import clsx from 'clsx'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { BellOff, CheckCheck, Hash, MessageSquarePlus, Search, User } from 'lucide-react'
import { useMemo, useState } from 'react'
import { api } from '../../api/client'
import { useAllContacts, useChannels, useContactIndex } from '../../api/hooks'
import { qk } from '../../api/queryKeys'
import type { Contact } from '../../api/types'
import { CountBadge, NodeTypeBadge } from '../../components/Badge'
import { Button, IconButton } from '../../components/Button'
import { ErrorBox } from '../../components/ErrorBox'
import { Input, Segmented } from '../../components/Field'
import { Modal } from '../../components/Modal'
import { RelativeTime } from '../../components/RelativeTime'
import { Spinner } from '../../components/Spinner'
import { useToast } from '../../components/Toast'
import { convKey, type ConvRef } from './conv'

interface Row {
  key: string
  ref: ConvRef
  title: string
  subtitle: string
  lastAt: number
  unread: number
  muted: boolean
  hasHistory: boolean
}

type Filter = 'all' | 'dm' | 'channel' | 'unread'

function NewDmModal({ open, onClose, onPick }: { open: boolean; onClose: () => void; onPick: (key: string) => void }) {
  const { data: contacts, isLoading } = useAllContacts()
  const [q, setQ] = useState('')
  const list = useMemo(() => {
    const s = q.trim().toLowerCase()
    const all = (contacts ?? []).filter((c) => !c.blocked && (!s || c.name.toLowerCase().includes(s) || c.public_key.startsWith(s)))
    // Companions and rooms first: those are the nodes you message.
    const rank = (c: Contact) => (c.type === 1 ? 0 : c.type === 3 ? 1 : 2)
    return all.sort((a, b) => rank(a) - rank(b) || b.last_seen - a.last_seen).slice(0, 100)
  }, [contacts, q])
  return (
    <Modal open={open} onClose={onClose} title="New direct message" size="md">
      <div className="space-y-3">
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or key prefix" aria-label="Search contacts" data-autofocus />
        {isLoading ? (
          <Spinner label="Loading contacts" />
        ) : list.length === 0 ? (
          <p className="text-sm text-zinc-500">No matching contacts.</p>
        ) : (
          <ul className="max-h-80 divide-y divide-zinc-800 overflow-y-auto rounded-md border border-zinc-800">
            {list.map((c) => (
              <li key={c.public_key}>
                <button type="button" onClick={() => onPick(c.public_key)} className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-zinc-800">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-zinc-100">{c.name || c.public_key.slice(0, 12)}</span>
                    <span className="block font-mono text-[11px] text-zinc-500">{c.public_key.slice(0, 12)}</span>
                  </span>
                  <NodeTypeBadge type={c.type} />
                  <span className="text-[11px] text-zinc-500">
                    <RelativeTime secs={c.last_seen} />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Modal>
  )
}

export function ConversationList({ selected, onSelect }: { selected: string | null; onSelect: (ref: ConvRef) => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const idx = useContactIndex()
  const { data: channels } = useChannels()
  const convs = useQuery({ queryKey: qk.conversations, queryFn: api.conversations, staleTime: 30_000 })
  const [filter, setFilter] = useState<Filter>('all')
  const [search, setSearch] = useState('')
  const [picking, setPicking] = useState(false)

  const markAll = useMutation({
    mutationFn: api.markAllRead,
    onSuccess: () => qc.invalidateQueries({ queryKey: qk.conversations }),
    onError: (e) => toast.error('Could not mark all read', e),
  })

  const rows = useMemo<Row[]>(() => {
    const chById = new Map((channels ?? []).map((c) => [String(c.id), c]))
    const out: Row[] = []
    const seen = new Set<string>()
    for (const c of convs.data ?? []) {
      const ref: ConvRef = { kind: c.kind, id: c.conversation }
      const key = convKey(ref)
      seen.add(key)
      const ch = c.kind === 'channel' ? chById.get(c.conversation) : undefined
      const title = c.kind === 'dm' ? idx.byKey.get(c.conversation)?.name || c.conversation.slice(0, 12) : ch?.name || `Channel ${c.conversation}`
      const prefix = c.kind === 'channel' && c.last_sender ? `${c.last_sender}: ` : ''
      out.push({ key, ref, title, subtitle: prefix + c.last_text, lastAt: c.last_at, unread: c.unread, muted: !!ch?.muted, hasHistory: true })
    }
    // Channels with no messages yet still get an entry so they can be opened.
    for (const ch of channels ?? []) {
      const ref: ConvRef = { kind: 'channel', id: String(ch.id) }
      const key = convKey(ref)
      if (seen.has(key)) continue
      out.push({ key, ref, title: ch.name, subtitle: 'No messages yet', lastAt: 0, unread: 0, muted: ch.muted, hasHistory: false })
    }
    // An opened DM without history (started from the picker).
    if (selected && !seen.has(selected) && selected.startsWith('dm:')) {
      const id = selected.slice(3)
      out.unshift({ key: selected, ref: { kind: 'dm', id }, title: idx.byKey.get(id)?.name || id.slice(0, 12), subtitle: 'New conversation', lastAt: 0, unread: 0, muted: false, hasHistory: false })
    }
    return out
  }, [convs.data, channels, idx, selected])

  const shown = rows.filter((r) => {
    if (filter === 'dm' && r.ref.kind !== 'dm') return false
    if (filter === 'channel' && r.ref.kind !== 'channel') return false
    if (filter === 'unread' && r.unread === 0) return false
    const s = search.trim().toLowerCase()
    return !s || r.title.toLowerCase().includes(s) || r.subtitle.toLowerCase().includes(s)
  })
  const totalUnread = rows.reduce((n, r) => n + (r.muted ? 0 : r.unread), 0)

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="space-y-2 border-b border-zinc-800 p-2">
        <div className="flex items-center gap-1">
          <h1 className="flex-1 px-1 text-sm font-semibold text-zinc-100">Messages</h1>
          <IconButton label="Mark all read" onClick={() => markAll.mutate()} disabled={totalUnread === 0 || markAll.isPending}>
            <CheckCheck className="h-4 w-4" />
          </IconButton>
          <Button size="sm" variant="secondary" icon={<MessageSquarePlus className="h-3.5 w-3.5" />} onClick={() => setPicking(true)}>
            New
          </Button>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" aria-hidden="true" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filter conversations" aria-label="Filter conversations" className="pl-7" />
        </div>
        <Segmented
          label="Conversation type"
          size="xs"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'All' },
            { value: 'dm', label: 'Direct' },
            { value: 'channel', label: 'Channels' },
            { value: 'unread', label: `Unread${totalUnread ? ` (${totalUnread})` : ''}` },
          ]}
        />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {convs.isLoading ? (
          <div className="flex justify-center py-6">
            <Spinner label="Loading" />
          </div>
        ) : convs.error ? (
          <div className="p-2">
            <ErrorBox error={convs.error} title="Could not load conversations" />
          </div>
        ) : shown.length === 0 ? (
          <p className="p-4 text-center text-xs text-zinc-500">No conversations.</p>
        ) : (
          <ul aria-label="Conversations">
            {shown.map((r) => {
              const active = r.key === selected
              return (
                <li key={r.key}>
                  <button
                    type="button"
                    onClick={() => onSelect(r.ref)}
                    aria-current={active ? 'true' : undefined}
                    className={clsx('flex w-full items-start gap-2 border-b border-zinc-800/60 px-3 py-2 text-left transition-colors', active ? 'bg-zinc-800' : 'hover:bg-zinc-800/50')}
                  >
                    <span className={clsx('mt-0.5 shrink-0', r.ref.kind === 'channel' ? 'text-violet-400' : 'text-sky-400')} aria-hidden="true">
                      {r.ref.kind === 'channel' ? <Hash className="h-4 w-4" /> : <User className="h-4 w-4" />}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1">
                        <span className={clsx('truncate text-sm', r.unread && !r.muted ? 'font-semibold text-zinc-100' : 'text-zinc-200')}>{r.title}</span>
                        {r.muted && <BellOff className="h-3 w-3 shrink-0 text-zinc-500" aria-label="Muted" />}
                        <span className="ml-auto shrink-0 text-[11px] text-zinc-500">{r.lastAt ? <RelativeTime ms={r.lastAt} /> : null}</span>
                      </span>
                      <span className="flex items-center gap-1">
                        <span className={clsx('min-w-0 flex-1 truncate text-xs', r.hasHistory ? 'text-zinc-400' : 'text-zinc-600 italic')}>{r.subtitle}</span>
                        {r.unread > 0 && (r.muted ? <span className="text-[11px] text-zinc-500">{r.unread}</span> : <CountBadge count={r.unread} />)}
                      </span>
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
      <NewDmModal
        open={picking}
        onClose={() => setPicking(false)}
        onPick={(key) => {
          setPicking(false)
          onSelect({ kind: 'dm', id: key })
        }}
      />
    </div>
  )
}
