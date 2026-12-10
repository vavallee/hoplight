// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import clsx from 'clsx'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { SendHorizontal } from 'lucide-react'
import { useImperativeHandle, useRef, useState, type KeyboardEvent, type Ref } from 'react'
import { api } from '../../api/client'
import { useRadio } from '../../api/hooks'
import type { Message } from '../../api/types'
import { applyEvent } from '../../api/wsCache'
import { useAuth } from '../../auth/AuthContext'
import { missingPermissionText } from '../../auth/permissions'
import { Button } from '../../components/Button'
import { useToast } from '../../components/Toast'
import { composerLimit, utf8ByteLength } from '../../lib/bytes'
import type { ConvRef } from './conv'

export interface ComposerHandle {
  /** Put "@[name] " at the start of the draft. */
  mention: (name: string) => void
  /** Replace the draft. */
  fill: (text: string) => void
}

export function Composer({ conv, label, ref }: { conv: ConvRef; label: string; ref?: Ref<ComposerHandle> }) {
  const input = useRef<HTMLTextAreaElement>(null)
  const qc = useQueryClient()
  const toast = useToast()
  const { can } = useAuth()
  const { data: radio } = useRadio()
  const [text, setText] = useState('')
  const selfName = radio?.state.self?.name ?? ''
  const limit = composerLimit(conv.kind, selfName)
  const used = utf8ByteLength(text)
  const over = used > limit
  const allowed = can('messages:send')
  const connected = radio?.state.state === 'connected'

  useImperativeHandle(
    ref,
    () => ({
      mention: (name) => {
        const tag = `@[${name}] `
        setText((t) => (t.startsWith(tag) ? t : tag + t))
        input.current?.focus()
      },
      fill: (t) => {
        setText(t)
        input.current?.focus()
      },
    }),
    [],
  )

  const send = useMutation({
    mutationFn: (t: string) => (conv.kind === 'dm' ? api.sendDM(conv.id, t) : api.sendChannel(Number(conv.id), t)),
    onSuccess: (m: Message) => {
      setText('')
      // Same path as the WebSocket message.new event (deduplicated by id).
      applyEvent(qc, { seq: 0, type: 'message.new', ts: new Date().toISOString(), data: m })
    },
    onError: (e) => toast.error('Message not sent', e),
  })

  const submit = () => {
    const t = text.trim()
    if (!t || over || send.isPending || !allowed) return
    send.mutate(t)
  }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      submit()
    }
  }
  const reason = !allowed ? missingPermissionText('messages:send') : undefined

  return (
    <div className="border-t border-zinc-800 bg-zinc-950 p-2 sm:p-3">
      {!connected && radio && <p className="mb-1.5 text-xs text-amber-400">Radio is {radio.state.state}; messages cannot be sent until it reconnects.</p>}
      <div className="flex items-end gap-2">
        <div className="relative min-w-0 flex-1">
          <textarea
            ref={input}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKey}
            rows={1}
            disabled={!allowed}
            placeholder={reason ?? `Message ${label}`}
            title={reason}
            aria-label={`Message ${label}`}
            aria-describedby="composer-bytes"
            className={clsx(
              'block max-h-32 min-h-9 w-full resize-y rounded-md border bg-zinc-900 px-3 py-2 pr-16 text-sm text-zinc-100 placeholder:text-zinc-500 focus:ring-1 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60',
              over ? 'border-red-500 focus:ring-red-500' : 'border-zinc-700 focus:border-emerald-500 focus:ring-emerald-500',
            )}
          />
          <span
            id="composer-bytes"
            aria-live="polite"
            className={clsx('pointer-events-none absolute right-2 bottom-2 font-mono text-[11px] tabular-nums', over ? 'text-red-400' : used > limit * 0.85 ? 'text-amber-400' : 'text-zinc-500')}
            title={conv.kind === 'channel' ? `Channel limit: 160 bytes minus your node name "${selfName}" and ": "` : 'Direct message limit: 160 bytes'}
          >
            {used}/{limit}
          </span>
        </div>
        <Button variant="primary" onClick={submit} disabled={!text.trim() || over || !allowed} loading={send.isPending} title={reason ?? (over ? 'Message is too long' : 'Send (Enter)')} icon={<SendHorizontal className="h-4 w-4" />} className="h-9">
          <span className="hidden sm:inline">Send</span>
        </Button>
      </div>
      {over && <p className="mt-1 text-xs text-red-400">Too long by {used - limit} byte{used - limit === 1 ? '' : 's'} (UTF-8; emoji and accents take several bytes).</p>}
    </div>
  )
}
