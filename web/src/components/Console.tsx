// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import clsx from 'clsx'
import { CornerDownLeft } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { clockTime } from '../lib/format'
import { Button } from './Button'

export interface ConsoleLine {
  id: string | number
  ts: number // ms
  kind: 'cmd' | 'reply' | 'error' | 'info'
  text: string
}

/**
 * Terminal-style console used for the companion CLI and repeater remote CLI.
 * Output is plain text (mesh replies are attacker-controlled).
 */
export function Console({
  lines,
  onSubmit,
  busy,
  disabled,
  disabledReason,
  placeholder = 'Type a command and press Enter',
  label,
  suggestions,
}: {
  lines: ConsoleLine[]
  onSubmit: (cmd: string) => void
  busy?: boolean
  disabled?: boolean
  disabledReason?: string
  placeholder?: string
  label: string
  suggestions?: string[]
}) {
  const [value, setValue] = useState('')
  const [history, setHistory] = useState<string[]>([])
  const [hIdx, setHIdx] = useState(-1)
  const out = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = out.current
    if (el) el.scrollTop = el.scrollHeight
  }, [lines.length])

  const submit = () => {
    const cmd = value.trim()
    if (!cmd || busy || disabled) return
    setHistory((h) => [cmd, ...h.filter((x) => x !== cmd)].slice(0, 50))
    setHIdx(-1)
    setValue('')
    onSubmit(cmd)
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
  return (
    <div className="flex flex-col overflow-hidden rounded-md border border-zinc-800 bg-zinc-950">
      <div ref={out} role="log" aria-label={`${label} output`} aria-live="polite" className="h-72 overflow-y-auto p-3 font-mono text-xs leading-5">
        {lines.length === 0 && <p className="text-zinc-500">No output yet.</p>}
        {lines.map((l) => (
          <div key={l.id} className="flex gap-2">
            <span className="shrink-0 text-zinc-600 select-none">{clockTime(l.ts)}</span>
            <span
              className={clsx(
                'min-w-0 break-words whitespace-pre-wrap',
                l.kind === 'cmd' && 'text-emerald-300',
                l.kind === 'reply' && 'text-zinc-200',
                l.kind === 'error' && 'text-red-400',
                l.kind === 'info' && 'text-zinc-400 italic',
              )}
            >
              {l.kind === 'cmd' ? `> ${l.text}` : l.text}
            </span>
          </div>
        ))}
        {busy && <div className="text-zinc-500">waiting for reply…</div>}
      </div>
      <div className="flex items-center gap-2 border-t border-zinc-800 p-2">
        <span className="font-mono text-xs text-emerald-400" aria-hidden="true">
          &gt;
        </span>
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={onKey}
          disabled={disabled}
          placeholder={disabled ? disabledReason : placeholder}
          aria-label={`${label} command`}
          list={suggestions ? `${label}-suggest` : undefined}
          autoComplete="off"
          spellCheck={false}
          className="min-w-0 flex-1 bg-transparent font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:outline-none disabled:cursor-not-allowed"
        />
        {suggestions && (
          <datalist id={`${label}-suggest`}>
            {suggestions.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        )}
        <Button size="sm" variant="primary" onClick={submit} disabled={disabled || !value.trim()} loading={busy} icon={<CornerDownLeft className="h-3.5 w-3.5" />} title={disabled ? disabledReason : undefined}>
          Send
        </Button>
      </div>
    </div>
  )
}
