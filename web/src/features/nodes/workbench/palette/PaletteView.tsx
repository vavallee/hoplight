// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import clsx from 'clsx'
import { Search, X } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { filterCommands, type Command, type Entry, type Gating } from './commands'

export interface PaletteViewProps {
  open: boolean
  onClose: () => void
  commands: Command[]
  gating: Gating
}

/**
 * The command palette: a combobox over a listbox, no library. Type to filter;
 * Up and Down move, Home and End jump, Enter runs, Escape closes and puts
 * focus back where it was. A command that cannot run stays listed with the
 * reason, and Enter on it does nothing. On a phone it is a sheet from the
 * bottom with 44 px rows.
 */
export function PaletteView({ open, onClose, commands, gating }: PaletteViewProps) {
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const dialog = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const uid = useId()
  const entries = useMemo(() => filterCommands(commands, query, gating), [commands, query, gating])

  // Reset on open, remember the opener, give it focus back on close.
  useEffect(() => {
    if (!open) return
    const opener = document.activeElement as HTMLElement | null
    setQuery('')
    setActive(0)
    input.current?.focus()
    return () => opener?.focus?.()
  }, [open])

  // Start on the first command that can run.
  useEffect(() => {
    const first = entries.findIndex((e) => e.enabled)
    setActive(first < 0 ? 0 : first)
  }, [entries])

  const optId = (i: number) => `${uid}-opt-${i}`
  useEffect(() => {
    if (open) document.getElementById(optId(active))?.scrollIntoView?.({ block: 'nearest' })
  }, [active, open]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) return null

  const run = (e: Entry | undefined) => {
    if (!e || !e.enabled) return
    onClose()
    // After the dialog has closed and focus has returned, so a command that moves focus wins.
    setTimeout(() => e.cmd.run(), 0)
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onClose()
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActive((a) => (entries.length ? (a + 1) % entries.length : 0))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => (entries.length ? (a - 1 + entries.length) % entries.length : 0))
    } else if (e.key === 'Home' && e.ctrlKey) {
      e.preventDefault()
      setActive(0)
    } else if (e.key === 'End' && e.ctrlKey) {
      e.preventDefault()
      setActive(Math.max(0, entries.length - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      run(entries[active])
    } else if (e.key === 'Tab') {
      // Two focusable things: the box and the close button.
      const items = Array.from(dialog.current?.querySelectorAll<HTMLElement>('input,button:not([disabled])') ?? [])
      if (items.length === 0) return
      const first = items[0]!
      const last = items[items.length - 1]!
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
  }

  let lastGroup = ''
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-start sm:p-4 sm:pt-[12vh]" onKeyDown={onKey}>
      <div className="absolute inset-0 bg-black/70" onClick={onClose} aria-hidden="true" />
      <div
        ref={dialog}
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        className="relative flex max-h-[85dvh] w-full flex-col overflow-hidden rounded-t-xl border border-zinc-700 bg-zinc-900 shadow-2xl sm:max-h-[70dvh] sm:max-w-xl sm:rounded-lg"
      >
        <div className="flex items-center gap-2 border-b-2 border-zinc-800 px-3 focus-within:border-emerald-500">
          <Search className="h-4 w-4 shrink-0 text-zinc-400" aria-hidden="true" />
          <input
            ref={input}
            role="combobox"
            aria-label="Type a command"
            aria-expanded="true"
            aria-controls={`${uid}-list`}
            aria-activedescendant={entries.length ? optId(active) : undefined}
            aria-autocomplete="list"
            autoComplete="off"
            spellCheck={false}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Request status, trace, go to a neighbour, switch repeater…"
            className="min-h-12 min-w-0 flex-1 bg-transparent text-sm text-zinc-100 placeholder:text-zinc-400 focus:outline-none"
          />
          <button type="button" onClick={onClose} aria-label="Close the command palette" className="inline-flex min-h-11 min-w-11 items-center justify-center rounded text-zinc-300 hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-emerald-500 sm:min-h-8 sm:min-w-8">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <ul id={`${uid}-list`} role="listbox" aria-label="Commands" className="min-h-0 flex-1 overflow-y-auto p-1">
          {entries.map((e, i) => {
            const head = query.trim() === '' && e.cmd.group !== lastGroup ? e.cmd.group : null
            lastGroup = e.cmd.group
            return (
              <li key={e.cmd.id} role="presentation">
                {head && (
                  <p role="presentation" className="px-2 pt-2 pb-1 text-[11px] font-semibold tracking-wide text-zinc-400 uppercase">
                    {head}
                  </p>
                )}
                <div
                  id={optId(i)}
                  role="option"
                  aria-selected={i === active}
                  aria-disabled={!e.enabled}
                  onMouseMove={() => i !== active && setActive(i)}
                  onClick={() => run(e)}
                  className={clsx(
                    'flex min-h-11 cursor-pointer flex-col justify-center rounded-md px-2 py-1.5 text-sm sm:min-h-9',
                    i === active ? 'bg-zinc-700 text-zinc-50 ring-1 ring-emerald-500/70 ring-inset' : 'text-zinc-200',
                    !e.enabled && 'cursor-not-allowed text-zinc-400',
                  )}
                >
                  <span className="flex flex-wrap items-baseline gap-x-2">
                    <span className="font-medium">{e.cmd.title}</span>
                    {e.cmd.group !== 'This repeater' && query.trim() !== '' && <span className="text-[11px] text-zinc-400">{e.cmd.group}</span>}
                    {e.note && <span className="text-[11px] text-zinc-300">{e.note}</span>}
                  </span>
                  {e.reason && <span className="text-xs text-zinc-300">Unavailable: {e.reason}</span>}
                </div>
              </li>
            )
          })}
          {entries.length === 0 && <li role="presentation" className="px-3 py-6 text-center text-sm text-zinc-300">No command matches “{query}”.</li>}
        </ul>
        <p className="border-t border-zinc-800 px-3 py-1.5 text-[11px] text-zinc-400">
          <span className="hidden sm:inline">Up and Down to choose, Enter to run, Esc to close. </span>Commands that send a packet wait for their slot.
        </p>
      </div>
    </div>,
    document.body,
  )
}
