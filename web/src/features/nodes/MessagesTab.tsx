// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import clsx from 'clsx'
import { AlertCircle, Check, CheckCheck, Clock, ExternalLink, Send } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { api } from '../../api/client'
import { qk } from '../../api/queryKeys'
import type { Contact, Message } from '../../api/types'
import type { MessagePages } from '../../api/wsCache'
import { useCan } from '../../auth/AuthContext'
import { missingPermissionText } from '../../auth/permissions'
import { Button } from '../../components/Button'
import { Card } from '../../components/Card'
import { EmptyState } from '../../components/EmptyState'
import { ErrorBox } from '../../components/ErrorBox'
import { Textarea } from '../../components/Field'
import { RelativeTime } from '../../components/RelativeTime'
import { LoadingBlock } from '../../components/Spinner'
import { useToast } from '../../components/Toast'
import { absoluteTime } from '../../lib/format'
import { composerLimit, utf8ByteLength } from '../../lib/bytes'

const PAGE = 50

function StatusIcon({ m }: { m: Message }) {
  if (m.direction !== 'out') return null
  const map = {
    sending: { I: Clock, c: 'text-zinc-400', t: 'Sending' },
    sent: { I: Check, c: 'text-zinc-400', t: `Sent${m.attempt > 0 ? ` (attempt ${m.attempt + 1})` : ''}, awaiting ACK` },
    delivered: { I: CheckCheck, c: 'text-emerald-400', t: 'Delivered (ACK received)' },
    failed: { I: AlertCircle, c: 'text-red-400', t: 'Failed: no ACK' },
    '': { I: Check, c: 'text-zinc-500', t: 'Sent' },
    received: { I: Check, c: 'text-zinc-500', t: 'Received' },
  }[m.status]
  return <map.I className={clsx('h-3.5 w-3.5', map.c)} aria-label={map.t} />
}

function Bubble({ m }: { m: Message }) {
  const out = m.direction === 'out'
  const meta = [
    absoluteTime(m.received_at),
    m.snr !== null ? `SNR ${m.snr} dB` : null,
    m.rssi !== null ? `RSSI ${m.rssi} dBm` : null,
    m.path_len !== null && m.path_len >= 0 ? `${m.path_len} hops` : null,
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <li className={clsx('flex', out ? 'justify-end' : 'justify-start')}>
      <div className={clsx('max-w-[85%] rounded-lg px-3 py-1.5 text-sm', out ? 'bg-emerald-900/40 ring-1 ring-emerald-800/60' : 'bg-zinc-800 ring-1 ring-zinc-700')} title={meta}>
        <p className="break-words whitespace-pre-wrap text-zinc-100">{m.text}</p>
        <div className="mt-0.5 flex items-center justify-end gap-1.5 text-[11px] text-zinc-400">
          <RelativeTime ms={m.received_at} />
          {!out && m.snr !== null && <span className="font-mono">{m.snr} dB</span>}
          <StatusIcon m={m} />
        </div>
      </div>
    </li>
  )
}

export function MessagesTab({ contact }: { contact: Contact }) {
  const key = contact.public_key
  const can = useCan()
  const allowed = can('messages:send')
  const qc = useQueryClient()
  const toast = useToast()
  const [text, setText] = useState('')
  const list = useRef<HTMLDivElement>(null)

  const q = useInfiniteQuery({
    queryKey: qk.messages('dm', key),
    queryFn: ({ pageParam }) => api.messages({ kind: 'dm', conversation: key, before: pageParam, limit: PAGE }),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last) => (last.length >= PAGE ? last[last.length - 1].id : undefined),
  })

  // Oldest first for display; ignore CLI traffic (txt_type 1) to repeaters.
  const messages = useMemo(() => (q.data?.pages.flat() ?? []).filter((m) => m.txt_type !== 1).slice().reverse(), [q.data])
  const newest = messages.length ? messages[messages.length - 1].id : 0

  useEffect(() => {
    const el = list.current
    if (el) el.scrollTop = el.scrollHeight
  }, [newest])

  useEffect(() => {
    if (!newest) return
    api
      .markRead(`dm:${key}`, newest)
      .then(() => qc.invalidateQueries({ queryKey: qk.conversations }))
      .catch(() => {})
  }, [newest, key, qc])

  const send = useMutation({
    mutationFn: (t: string) => api.sendDM(key, t),
    onSuccess: (m) => {
      setText('')
      qc.setQueryData<MessagePages>(qk.messages('dm', key), (old) => {
        if (!old || old.pages.length === 0) return old
        if (old.pages.some((p) => p.some((x) => x.id === m.id))) return old
        const pages = old.pages.slice()
        pages[0] = [m, ...pages[0]]
        return { ...old, pages }
      })
    },
    onError: (e) => toast.error('Message not sent', e),
  })

  const limit = composerLimit('dm')
  const used = utf8ByteLength(text)
  const over = used > limit
  const submit = () => {
    const t = text.trim()
    if (!t || over || !allowed || send.isPending) return
    send.mutate(t)
  }

  return (
    <Card
      title="Direct messages"
      flush
      actions={
        <Link to={`/messages/dm:${key}`} className="inline-flex items-center gap-1 text-xs text-emerald-400 hover:underline">
          Open in Messages <ExternalLink className="h-3 w-3" />
        </Link>
      }
    >
      <div ref={list} className="h-[26rem] overflow-y-auto px-3 py-2" aria-label="Message thread" role="log">
        {q.isLoading ? (
          <LoadingBlock />
        ) : q.error ? (
          <ErrorBox error={q.error} title="Could not load messages" />
        ) : messages.length === 0 ? (
          <EmptyState title="No messages with this node yet" />
        ) : (
          <>
            {q.hasNextPage && (
              <div className="mb-2 flex justify-center">
                <Button size="xs" loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
                  Load older
                </Button>
              </div>
            )}
            <ul className="space-y-1.5">
              {messages.map((m) => (
                <Bubble key={m.id} m={m} />
              ))}
            </ul>
          </>
        )}
      </div>
      <form
        className="border-t border-zinc-800 p-2"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <div className="flex items-end gap-2">
          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                submit()
              }
            }}
            rows={2}
            className="min-h-0 resize-none"
            placeholder={allowed ? `Message ${contact.name || 'node'}…` : missingPermissionText('messages:send')}
            disabled={!allowed}
            aria-label="Message text"
          />
          <Button type="submit" variant="primary" disabled={!allowed || over || !text.trim()} loading={send.isPending} icon={<Send className="h-3.5 w-3.5" />} title={allowed ? undefined : missingPermissionText('messages:send')}>
            Send
          </Button>
        </div>
        <p className={clsx('mt-1 text-right font-mono text-[11px]', over ? 'text-red-400' : used > limit - 20 ? 'text-amber-400' : 'text-zinc-500')} aria-live="polite">
          {used}/{limit} bytes
        </p>
      </form>
    </Card>
  )
}
