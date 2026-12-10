// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import clsx from 'clsx'
import { AlertCircle, Check, CheckCheck, ChevronDown, Clock, Copy, Reply, RotateCw, Route } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { ContactIndex } from '../../api/hooks'
import type { Message } from '../../api/types'
import { PathChain } from '../../components/PathChain'
import { RssiPill, SnrPill } from '../../components/SignalPill'
import { absoluteTime, clockTime } from '../../lib/format'
import { hopCountLabel } from '../../lib/paths'
import { pathSummary, splitMentions } from './paths'

function DmStatus({ m }: { m: Message }) {
  const attempt = m.attempt > 0 ? ` (attempt ${m.attempt + 1})` : ''
  switch (m.status) {
    case 'sending':
      return (
        <span className="inline-flex items-center gap-0.5 text-zinc-400" title={`Sending${attempt}`} aria-label={`Sending${attempt}`}>
          <Clock className="h-3 w-3 animate-pulse" />
          {m.attempt > 0 && <span>×{m.attempt + 1}</span>}
        </span>
      )
    case 'sent':
      return (
        <span className="inline-flex items-center gap-0.5 text-zinc-400" title={`Sent, waiting for ACK${attempt}`} aria-label={`Sent, waiting for acknowledgement${attempt}`}>
          <Check className="h-3 w-3" />
          {m.attempt > 0 && <span>×{m.attempt + 1}</span>}
        </span>
      )
    case 'delivered':
      return (
        <span className="text-emerald-400" title={`Delivered (ACK received)${attempt}`} aria-label={`Delivered${attempt}`}>
          <CheckCheck className="h-3.5 w-3.5" />
        </span>
      )
    case 'failed':
      return (
        <span className="inline-flex items-center gap-0.5 text-red-400" title={`Not acknowledged after ${m.attempt + 1} attempt(s)`} aria-label="Delivery failed">
          <AlertCircle className="h-3 w-3" /> failed
        </span>
      )
  }
  return null
}

function Action({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} title={label} aria-label={label} className="-my-1 rounded p-1.5 text-zinc-500 hover:bg-zinc-700/60 hover:text-zinc-100">
      {children}
    </button>
  )
}

/** Every copy of the message: when it arrived, how strong, and through whom. */
function Paths({ m, sender }: { m: Message; sender: string }) {
  const paths = m.paths ?? []
  const out = m.direction === 'out'
  const first = paths[0]?.received_at ?? 0
  return (
    <div className="mt-1.5 space-y-2 border-t border-zinc-700/60 pt-1.5">
      <ol className="space-y-2">
        {paths.map((p, i) => (
          <li key={p.packet_id ?? i} className="space-y-1">
            <p className="flex flex-wrap items-center gap-x-2 text-[11px] text-zinc-400">
              <span className="font-medium text-zinc-300">{hopCountLabel(p.hops?.length ?? 0)}</span>
              <span title={absoluteTime(p.received_at)}>{i === 0 ? clockTime(p.received_at) : `+${((p.received_at - first) / 1000).toFixed(1)} s`}</span>
              <SnrPill snr={p.snr} />
              {p.rssi !== null && <RssiPill rssi={p.rssi} />}
            </p>
            <PathChain hops={p.hops ?? []} from={out ? 'you' : sender} to="you" />
          </li>
        ))}
      </ol>
      <p className="text-[11px] text-zinc-500">
        Signal readings are for the last hop to your radio. Dashed names are guesses.
        {m.kind === 'dm' && paths.some((p) => p.packet_id) && ' Direct messages are encrypted, so copies are matched by sender, hop count and timing.'}
      </p>
    </div>
  )
}

export function MessageItem({ m, idx, showSender, selfName, onReply, onResend }: { m: Message; idx: ContactIndex; showSender: boolean; selfName?: string; onReply?: (name: string) => void; onResend?: (text: string) => void }) {
  const [open, setOpen] = useState(false)
  const out = m.direction === 'out'
  const sender = m.kind === 'dm' ? idx.byKey.get(m.sender_key)?.name || m.sender_name || m.sender_key.slice(0, 8) : m.sender_name || 'unknown'
  const meta = [`Received ${absoluteTime(m.received_at)}`, m.sender_timestamp ? `Sender clock ${absoluteTime(m.sender_timestamp * 1000)}` : ''].filter(Boolean).join('\n')
  const summary = pathSummary(m)
  const expandable = (m.paths?.length ?? 0) > 0
  const parts = splitMentions(m.text)
  const mentionsMe = !out && !!selfName && parts.some((p) => 'mention' in p && p.mention === selfName)
  return (
    <li className={clsx('flex', out ? 'justify-end' : 'justify-start')}>
      <div
        className={clsx(
          'min-w-0 rounded-lg px-3 py-1.5',
          open ? 'w-full sm:max-w-[85%]' : 'max-w-[88%] sm:max-w-[70%]',
          out ? 'bg-emerald-900/40 ring-1 ring-emerald-800/50' : 'bg-zinc-800/80 ring-1',
          !out && (mentionsMe ? 'ring-amber-500/60' : 'ring-zinc-700/50'),
        )}
      >
        {showSender && !out && <p className="truncate text-xs font-semibold text-sky-300">{sender}</p>}
        <p className="text-sm break-words whitespace-pre-wrap text-zinc-100 [overflow-wrap:anywhere]">
          {parts.map((p, i) =>
            'mention' in p ? (
              <span key={i} className={clsx('rounded px-1 font-medium', p.mention === selfName ? 'bg-amber-500/25 text-amber-200' : 'bg-sky-500/15 text-sky-300')}>
                @{p.mention}
              </span>
            ) : (
              p.text
            ),
          )}
        </p>
        {summary &&
          (expandable ? (
            <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="mt-1 flex w-full min-w-0 items-center gap-1 rounded py-0.5 text-left text-[11px] text-zinc-400 hover:text-emerald-300">
              <Route className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className={clsx('min-w-0', open ? 'break-words' : 'truncate')}>{summary}</span>
              <ChevronDown className={clsx('ml-auto h-3 w-3 shrink-0 transition-transform', open && 'rotate-180')} aria-hidden="true" />
            </button>
          ) : (
            <p className="mt-1 flex items-center gap-1 text-[11px] text-zinc-500">
              <Route className="h-3 w-3 shrink-0" aria-hidden="true" />
              {summary}
            </p>
          ))}
        {open && <Paths m={m} sender={sender} />}
        <div className="mt-0.5 flex flex-wrap items-center justify-end gap-x-1.5 text-[11px] text-zinc-500">
          {!out && m.kind === 'channel' && onReply && m.sender_name && (
            <Action label={`Reply to ${sender}`} onClick={() => onReply(m.sender_name)}>
              <Reply className="h-3.5 w-3.5" />
            </Action>
          )}
          {out && m.status === 'failed' && onResend && (
            <Action label="Send again" onClick={() => onResend(m.text)}>
              <RotateCw className="h-3.5 w-3.5" />
            </Action>
          )}
          <Action label="Copy text" onClick={() => void navigator.clipboard?.writeText(m.text)}>
            <Copy className="h-3 w-3" />
          </Action>
          <time dateTime={new Date(m.received_at).toISOString()} title={meta}>
            {clockTime(m.received_at)}
          </time>
          {out && m.kind === 'dm' && <DmStatus m={m} />}
        </div>
      </div>
    </li>
  )
}
