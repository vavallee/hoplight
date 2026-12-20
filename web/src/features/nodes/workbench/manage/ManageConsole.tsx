// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { skipToken, useMutation, useQuery } from '@tanstack/react-query'
import { Copy, CornerDownLeft } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { qk } from '../../../../api/queryKeys'
import type { Contact } from '../../../../api/types'
import type { CliLogEntry } from '../../../../api/wsCache'
import { useCan } from '../../../../auth/AuthContext'
import { missingPermissionText } from '../../../../auth/permissions'
import { Button } from '../../../../components/Button'
import { Card } from '../../../../components/Card'
import { ConfirmDialog } from '../../../../components/ConfirmDialog'
import { Input } from '../../../../components/Field'
import { errorMessage, useToast } from '../../../../components/Toast'
import { clockTime } from '../../../../lib/format'
import { cliCall } from './cliSession'
import { requestKey } from '../useInFlight'

export interface Line {
  id: string
  ts: number
  kind: 'cmd' | 'reply' | 'error' | 'info'
  text: string
}

export const SUGGESTIONS = ['ver', 'clock', 'clock sync', 'neighbors', 'get radio', 'get tx', 'get name', 'get advert.interval', 'get flood.max', 'region list allowed', 'advert', 'reboot']

/** Commands that change the repeater or take it offline ask first. Reads (`get`, `ver`, `clock`, `neighbors`, `region list`) do not. */
export function needsConfirmation(cmd: string): string | null {
  const c = cmd.trim().toLowerCase()
  if (/^(reboot|clkreboot)\b/.test(c)) return 'The repeater restarts and is off the mesh for a short while. A reboot gets no reply.'
  if (/^(erase|poweroff|shutdown)\b/.test(c)) return 'This can leave the repeater off the mesh until someone visits it.'
  if (/^set radio\b|^tempradio\b/.test(c)) return 'Radio parameters can cut the repeater off if its neighbours do not use the same values.'
  if (/^(set|password|setperm|start ota|region (put|remove|def|default|home|save|load|allowf|denyf)|neighbor\.remove)\b/.test(c)) return 'This changes a setting on the repeater.'
  return null
}

let seq = 0

/** The raw console: history with Up and Down, suggestions, async replies, copy. Sized to its output. */
export function ManageConsole({ contact }: { contact: Contact }) {
  const key = contact.public_key
  const can = useCan()
  const allowed = can('repeater:admin')
  const toast = useToast()
  const inputId = useId()
  const [local, setLocal] = useState<Line[]>([])
  const [value, setValue] = useState('')
  const [history, setHistory] = useState<string[]>([])
  const [hIdx, setHIdx] = useState(-1)
  const [phase, setPhase] = useState('')
  const [confirm, setConfirm] = useState<{ cmd: string; why: string } | null>(null)
  const out = useRef<HTMLDivElement>(null)
  // Replies that arrive after the request timed out come in by WebSocket (repeater.cli events without a command).
  const ws = useQuery<CliLogEntry[]>({ queryKey: qk.cliLog(key), queryFn: skipToken, staleTime: Infinity })
  const push = (kind: Line['kind'], text: string) => setLocal((l) => [...l.slice(-300), { id: `l${++seq}`, ts: Date.now(), kind, text }])
  const run = useMutation({
    mutationKey: requestKey(key, 'cli'),
    mutationFn: (cmd: string) => cliCall(contact, cmd, setPhase),
    onMutate: (cmd) => push('cmd', cmd),
    onSuccess: (r) => push('reply', r || '(empty reply)'),
    onError: (e) => push('error', errorMessage(e)),
    onSettled: () => setPhase(''),
  })
  const lines = useMemo(() => {
    const asyncLines: Line[] = (ws.data ?? []).filter((e) => !e.command).map((e, i) => ({ id: `w${i}-${e.ts}`, ts: e.ts, kind: 'info', text: `async reply: ${e.reply}` }))
    return [...local, ...asyncLines].sort((a, b) => a.ts - b.ts)
  }, [local, ws.data])
  useEffect(() => {
    const el = out.current
    if (el) el.scrollTop = el.scrollHeight
  }, [lines.length])

  const send = (cmd: string) => {
    setHistory((h) => [cmd, ...h.filter((x) => x !== cmd)].slice(0, 50))
    setHIdx(-1)
    setValue('')
    run.mutate(cmd)
  }
  const submit = () => {
    const cmd = value.trim()
    if (!cmd || run.isPending || !allowed) return
    const why = needsConfirmation(cmd)
    if (why) setConfirm({ cmd, why })
    else send(cmd)
  }
  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      submit()
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      const n = Math.min(history.length - 1, hIdx + 1)
      if (n >= 0) {
        setHIdx(n)
        setValue(history[n])
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      const n = hIdx - 1
      setHIdx(n)
      setValue(n >= 0 ? history[n] : '')
    }
  }
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success('Copied')
    } catch {
      toast.error('Could not copy', 'The browser refused clipboard access')
    }
  }
  return (
    <Card
      title="Console"
      subtitle="Raw commands over the mesh; replies take seconds"
      actions={
        <>
          <Button size="xs" variant="ghost" icon={<Copy className="h-3 w-3" />} disabled={lines.length === 0} onClick={() => void copy(lines.map((l) => (l.kind === 'cmd' ? `> ${l.text}` : l.text)).join('\n'))}>
            Copy all
          </Button>
          <Button size="xs" variant="ghost" onClick={() => setLocal([])} disabled={local.length === 0}>
            Clear
          </Button>
        </>
      }
    >
      <div className="overflow-hidden rounded-md border border-zinc-800 bg-zinc-950">
        <div ref={out} role="log" aria-label="Console output" aria-live="polite" className="max-h-64 min-h-0 overflow-y-auto p-3 font-mono text-xs leading-5">
          {lines.length === 0 && <p className="text-zinc-400">No output yet. Try ver or neighbors.</p>}
          {lines.map((l) => (
            <div key={l.id} className="group flex gap-2">
              <span className="shrink-0 select-none text-zinc-500">{clockTime(l.ts)}</span>
              <span className={`min-w-0 break-words whitespace-pre-wrap ${l.kind === 'cmd' ? 'text-emerald-300' : l.kind === 'error' ? 'text-red-300' : l.kind === 'info' ? 'text-zinc-300 italic' : 'text-zinc-200'}`}>
                {l.kind === 'cmd' ? `> ${l.text}` : l.kind === 'error' ? `Error: ${l.text}` : l.text}
              </span>
              {l.kind !== 'cmd' && (
                <button type="button" className="ml-auto shrink-0 rounded p-0.5 text-zinc-400 sm:opacity-0 hover:text-zinc-100 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-emerald-500 sm:group-hover:opacity-100" onClick={() => void copy(l.text)} aria-label={`Copy reply from ${clockTime(l.ts)}`}>
                  <Copy className="h-3 w-3" aria-hidden="true" />
                </button>
              )}
            </div>
          ))}
          {run.isPending && <div className="text-zinc-300">{phase || 'waiting for reply'}…</div>}
        </div>
        <div className="flex items-center gap-2 border-t border-zinc-800 p-2">
          <label htmlFor={inputId} className="sr-only">
            Console command
          </label>
          <span className="font-mono text-xs text-emerald-400" aria-hidden="true">
            &gt;
          </span>
          <Input
            id={inputId}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={onKey}
            disabled={!allowed}
            placeholder={allowed ? 'e.g. ver, neighbors, get radio' : missingPermissionText('repeater:admin')}
            autoComplete="off"
            spellCheck={false}
            className="min-w-0 flex-1 border-0 bg-transparent font-mono text-xs"
          />
          <Button size="sm" variant="primary" onClick={submit} disabled={!allowed || !value.trim()} loading={run.isPending} icon={<CornerDownLeft className="h-3.5 w-3.5" />}>
            Send
          </Button>
        </div>
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Command suggestions">
        {SUGGESTIONS.map((s) => (
          <button
            key={s}
            type="button"
            disabled={!allowed}
            onClick={() => {
              setValue(s)
              document.getElementById(inputId)?.focus()
            }}
            className="rounded border border-zinc-700 px-2 py-0.5 font-mono text-[11px] text-zinc-200 hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-emerald-500 disabled:opacity-50"
          >
            {s}
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs text-zinc-400">Up and Down recall earlier commands. Commands that change settings or restart the repeater ask first.</p>
      <ConfirmDialog
        open={confirm !== null}
        title={`Send “${confirm?.cmd ?? ''}”?`}
        body={confirm?.why}
        confirmLabel="Send"
        danger
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          const c = confirm
          setConfirm(null)
          if (c) send(c.cmd)
        }}
      />
    </Card>
  )
}
