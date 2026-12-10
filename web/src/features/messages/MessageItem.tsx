import clsx from 'clsx'
import { AlertCircle, Check, CheckCheck, Clock, Radio } from 'lucide-react'
import type { ContactIndex } from '../../api/hooks'
import type { Message } from '../../api/types'
import { absoluteTime, clockTime } from '../../lib/format'
import { LEVEL_TEXT, snrLevel } from '../../lib/signal'
import { messageHops } from './conv'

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

export function MessageItem({ m, idx, showSender }: { m: Message; idx: ContactIndex; showSender: boolean }) {
  const out = m.direction === 'out'
  const hops = messageHops(m.path, m.path_len)
  const sender = m.kind === 'dm' ? idx.byKey.get(m.sender_key)?.name || m.sender_name || m.sender_key.slice(0, 8) : m.sender_name || 'unknown'
  const meta = [
    `Received ${absoluteTime(m.received_at)}`,
    m.sender_timestamp ? `Sender clock ${absoluteTime(m.sender_timestamp * 1000)}` : '',
    m.snr !== null ? `SNR ${m.snr} dB` : '',
    m.rssi !== null ? `RSSI ${m.rssi} dBm` : '',
    m.path_len !== null ? (m.path_len === 0 ? 'Direct (0 hops)' : m.path_len < 0 || m.path_len === 255 ? 'Flood' : `${m.path_len} hop(s)`) : '',
    hops.length ? `Path ${hops.map((h) => idx.label(h)).join(' → ')}` : '',
  ]
    .filter(Boolean)
    .join('\n')
  const repeats = out ? m.heard_count - 1 : m.heard_count
  return (
    <li className={clsx('flex', out ? 'justify-end' : 'justify-start')}>
      <div className={clsx('max-w-[85%] min-w-0 rounded-lg px-3 py-1.5 sm:max-w-[70%]', out ? 'bg-emerald-900/40 ring-1 ring-emerald-800/50' : 'bg-zinc-800/80 ring-1 ring-zinc-700/50')}>
        {showSender && !out && <p className="truncate text-xs font-semibold text-sky-300">{sender}</p>}
        <p className="text-sm break-words whitespace-pre-wrap text-zinc-100">{m.text}</p>
        <div className="mt-0.5 flex flex-wrap items-center justify-end gap-x-2 text-[11px] text-zinc-500" title={meta}>
          {!out && m.snr !== null && <span className={clsx('font-mono', LEVEL_TEXT[snrLevel(m.snr)])}>{m.snr.toFixed(1)} dB</span>}
          {!out && m.path_len !== null && m.path_len >= 0 && m.path_len !== 255 && <span>{m.path_len === 0 ? 'direct' : `${m.path_len} hop${m.path_len === 1 ? '' : 's'}`}</span>}
          {m.kind === 'channel' && repeats > (out ? 0 : 1) && (
            <span className="inline-flex items-center gap-0.5" title={out ? `Heard ${repeats} repeat(s) of this message` : `Received ${repeats} copies via different paths`}>
              <Radio className="h-3 w-3" aria-hidden="true" /> heard ×{repeats}
            </span>
          )}
          {m.kind === 'channel' && out && repeats <= 0 && <span title="No repeater echo heard yet">not heard yet</span>}
          <time dateTime={new Date(m.received_at).toISOString()}>{clockTime(m.received_at)}</time>
          {out && m.kind === 'dm' && <DmStatus m={m} />}
        </div>
      </div>
    </li>
  )
}
