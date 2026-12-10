// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import clsx from 'clsx'
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowLeft, BellOff, Hash, Info, Search, X } from 'lucide-react'
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { api } from '../../api/client'
import { useChannelMap, useContactIndex, useRadio } from '../../api/hooks'
import { qk } from '../../api/queryKeys'
import type { Message } from '../../api/types'
import { Badge, NodeTypeBadge } from '../../components/Badge'
import { Button } from '../../components/Button'
import { EmptyState } from '../../components/EmptyState'
import { ErrorBox } from '../../components/ErrorBox'
import { Input } from '../../components/Field'
import { RelativeTime } from '../../components/RelativeTime'
import { Spinner } from '../../components/Spinner'
import { Composer, type ComposerHandle } from './Composer'
import { convKey, type ConvRef } from './conv'
import { MessageItem } from './MessageItem'

const PAGE = 50

function dayLabel(ms: number): string {
  const d = new Date(ms)
  const today = new Date()
  const y = new Date()
  y.setDate(today.getDate() - 1)
  if (d.toDateString() === today.toDateString()) return 'Today'
  if (d.toDateString() === y.toDateString()) return 'Yesterday'
  return d.toLocaleDateString(undefined, { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' })
}

interface ScrollState {
  height: number
  top: number
  nearBottom: boolean
  oldestId?: number
  newestId?: number
}

export function Thread({ conv, onBack }: { conv: ConvRef; onBack: () => void }) {
  const qc = useQueryClient()
  const idx = useContactIndex()
  const channels = useChannelMap()
  const contact = conv.kind === 'dm' ? idx.byKey.get(conv.id) : undefined
  const channel = conv.kind === 'channel' ? channels.get(conv.id) : undefined
  const title = conv.kind === 'dm' ? contact?.name || conv.id.slice(0, 12) : channel?.name || `Channel ${conv.id}`

  const q = useInfiniteQuery({
    queryKey: qk.messages(conv.kind, conv.id),
    queryFn: ({ pageParam }) => api.messages({ kind: conv.kind, conversation: conv.id, before: pageParam, limit: PAGE }),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => (last.length === PAGE ? last[last.length - 1].id : undefined),
    staleTime: 60_000,
  })

  // Oldest first for display; system/CLI replies (txt_type 1) are hidden.
  const msgs = useMemo<Message[]>(() => {
    const all = (q.data?.pages ?? []).flat().filter((m) => m.txt_type !== 1)
    const seen = new Set<number>()
    const out: Message[] = []
    for (const m of all) {
      if (seen.has(m.id)) continue
      seen.add(m.id)
      out.push(m)
    }
    return out.sort((a, b) => a.id - b.id)
  }, [q.data])

  const composer = useRef<ComposerHandle>(null)
  const selfName = useRadio().data?.state.self?.name
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState('')
  const needle = searching ? query.trim() : ''
  const found = useQuery({
    queryKey: [...qk.messages(conv.kind, conv.id), 'search', needle],
    queryFn: () => api.messages({ kind: conv.kind, conversation: conv.id, q: needle, limit: 100 }),
    enabled: needle.length >= 2,
  })

  const scroller = useRef<HTMLDivElement>(null)
  const sentinel = useRef<HTMLDivElement>(null)
  const st = useRef<ScrollState>({ height: 0, top: 0, nearBottom: true })
  const [showJump, setShowJump] = useState(false)

  const oldestId = msgs[0]?.id
  const newestId = msgs[msgs.length - 1]?.id

  useLayoutEffect(() => {
    const el = scroller.current
    if (!el) return
    const prev = st.current
    if (prev.newestId === undefined && newestId !== undefined) {
      el.scrollTop = el.scrollHeight // first render with data
    } else if (oldestId !== prev.oldestId && newestId === prev.newestId) {
      el.scrollTop = el.scrollHeight - prev.height + prev.top // older page prepended: keep position
    } else if (newestId !== prev.newestId && prev.nearBottom) {
      el.scrollTop = el.scrollHeight // new message while at the bottom: follow
    } else if (newestId !== prev.newestId) {
      setShowJump(true)
    }
    st.current = { height: el.scrollHeight, top: el.scrollTop, nearBottom: el.scrollHeight - el.scrollTop - el.clientHeight < 80, oldestId, newestId }
  }, [oldestId, newestId])

  const onScroll = () => {
    const el = scroller.current
    if (!el) return
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 80
    st.current = { ...st.current, height: el.scrollHeight, top: el.scrollTop, nearBottom: near }
    if (near && showJump) setShowJump(false)
  }

  const { hasNextPage, isFetchingNextPage, fetchNextPage } = q
  const hasMsgs = msgs.length > 0
  const loadOlder = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage()
  }, [hasNextPage, isFetchingNextPage, fetchNextPage])

  useEffect(() => {
    const el = sentinel.current
    const root = scroller.current
    if (!el || !root || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && loadOlder(), { root, rootMargin: '200px 0px 0px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [loadOlder, hasMsgs])

  // Mark read up to the newest message while the thread is open and visible.
  const marked = useRef(0)
  const key = convKey(conv)
  useEffect(() => {
    if (!newestId || newestId <= marked.current) return
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
    marked.current = newestId
    api
      .markRead(key, newestId)
      .then(() => qc.invalidateQueries({ queryKey: qk.conversations }))
      .catch(() => {
        marked.current = 0
      })
  }, [newestId, key, qc])

  const jump = () => {
    const el = scroller.current
    if (el) el.scrollTop = el.scrollHeight
    setShowJump(false)
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex min-h-12 items-center gap-2 border-b border-zinc-800 px-2 py-1.5 sm:px-3">
        <button type="button" onClick={onBack} className="rounded p-1.5 text-zinc-400 hover:bg-zinc-800 md:hidden" aria-label="Back to conversations">
          <ArrowLeft className="h-4 w-4" />
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            {conv.kind === 'channel' && <Hash className="h-4 w-4 shrink-0 text-violet-400" aria-hidden="true" />}
            <h2 className="truncate text-sm font-semibold text-zinc-100">{title}</h2>
            {contact && <NodeTypeBadge type={contact.type} />}
            {contact?.blocked && <Badge tone="red">blocked</Badge>}
            {channel?.muted && (
              <span title="Muted" className="text-zinc-500">
                <BellOff className="h-3.5 w-3.5" aria-label="Muted" />
              </span>
            )}
          </div>
          <p className="truncate text-xs text-zinc-400">
            {contact ? (
              <>
                {contact.out_path_len < 0 ? 'Flood route' : contact.out_path_len === 0 ? 'Direct (0 hops)' : `${contact.out_path_len} hop path`} · heard <RelativeTime secs={contact.last_seen} />
                {!contact.on_radio && <span className="text-amber-400"> · not on radio</span>}
              </>
            ) : channel ? (
              <>
                {channel.public ? 'Public channel' : 'Private channel'} · slot {channel.radio_index ?? <span className="text-amber-400">not loaded</span>}
              </>
            ) : conv.kind === 'dm' ? (
              <span className="font-mono">{conv.id.slice(0, 16)}…</span>
            ) : (
              'Unknown channel'
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setSearching(!searching)
            setQuery('')
          }}
          aria-pressed={searching}
          aria-label="Search this conversation"
          className="rounded-md p-1.5 text-zinc-300 hover:bg-zinc-800 aria-pressed:bg-zinc-800"
        >
          {searching ? <X className="h-4 w-4" /> : <Search className="h-4 w-4" />}
        </button>
        {contact && (
          <Link to={`/nodes/${contact.public_key}`} className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-zinc-300 hover:bg-zinc-800" title="Node details">
            <Info className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Node</span>
          </Link>
        )}
      </header>

      {searching && (
        <div className="border-b border-zinc-800 p-2">
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search messages or senders" aria-label="Search messages" autoFocus />
        </div>
      )}
      <div className="relative min-h-0 flex-1">
        {needle.length >= 2 && (
          <div className="absolute inset-0 z-10 overflow-y-auto bg-zinc-950 px-2 py-3 sm:px-4">
            {found.error ? (
              <ErrorBox error={found.error} title="Search failed" />
            ) : !found.data ? (
              <Spinner label="Searching" />
            ) : found.data.length === 0 ? (
              <EmptyState title="No matches" />
            ) : (
              <ol className="space-y-1.5" aria-label="Search results">
                {found.data.map((m) => (
                  <MessageItem key={m.id} m={m} idx={idx} showSender={conv.kind === 'channel'} selfName={selfName} />
                ))}
              </ol>
            )}
          </div>
        )}
        <div ref={scroller} onScroll={onScroll} className="h-full overflow-y-auto px-2 py-3 sm:px-4" role="log" aria-label={`Messages with ${title}`} aria-live="polite">
          <div ref={sentinel} />
          {q.isLoading ? (
            <div className="flex justify-center py-10">
              <Spinner label="Loading messages" />
            </div>
          ) : q.error ? (
            <ErrorBox error={q.error} title="Could not load messages" />
          ) : msgs.length === 0 ? (
            <EmptyState title="No messages yet" hint={conv.kind === 'dm' ? 'Send the first direct message below.' : 'Nothing has been heard on this channel yet.'} />
          ) : (
            <>
              <div className="flex justify-center pb-2">
                {q.hasNextPage ? (
                  <Button size="xs" variant="ghost" onClick={loadOlder} loading={q.isFetchingNextPage}>
                    Load older messages
                  </Button>
                ) : (
                  <span className="text-[11px] text-zinc-600">Start of conversation</span>
                )}
              </div>
              <ol className="space-y-1.5">
                {msgs.map((m, i) => {
                  const prev = msgs[i - 1]
                  const newDay = !prev || new Date(prev.received_at).toDateString() !== new Date(m.received_at).toDateString()
                  const showSender = conv.kind === 'channel' && (newDay || !prev || prev.sender_name !== m.sender_name || prev.direction !== m.direction)
                  return (
                    <Fragment key={m.id}>
                      {newDay && (
                        <li className="flex items-center gap-2 py-2 text-[11px] text-zinc-500" aria-hidden="true">
                          <span className="h-px flex-1 bg-zinc-800" />
                          {dayLabel(m.received_at)}
                          <span className="h-px flex-1 bg-zinc-800" />
                        </li>
                      )}
                      <MessageItem
                        m={m}
                        idx={idx}
                        showSender={showSender}
                        selfName={selfName}
                        onReply={(name) => composer.current?.mention(name)}
                        onResend={(text) => composer.current?.fill(text)}
                      />
                    </Fragment>
                  )
                })}
              </ol>
            </>
          )}
        </div>
        {showJump && (
          <button
            type="button"
            onClick={jump}
            className={clsx('absolute right-4 bottom-3 inline-flex items-center gap-1 rounded-full bg-emerald-600 px-3 py-1 text-xs font-medium text-white shadow-lg hover:bg-emerald-500')}
          >
            <ArrowDown className="h-3.5 w-3.5" /> New messages
          </button>
        )}
      </div>
      <Composer ref={composer} conv={conv} label={title} />
    </div>
  )
}
