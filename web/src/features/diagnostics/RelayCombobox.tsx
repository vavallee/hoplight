// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import clsx from 'clsx'
import { useId, useMemo, useState, type KeyboardEvent } from 'react'
import { useAllContacts } from '../../api/hooks'
import type { Contact } from '../../api/types'
import { inputClass } from '../../components/Field'
import { NODE_COLOR, typeLabel, typeNameOf } from '../../lib/nodes'

export interface ComboPick {
  /** Contact picked from the list, if any. */
  contact?: Contact
  /** Raw hex typed by the user (when allowRaw). */
  raw?: string
}

/**
 * Autocomplete over known relays (repeaters and room servers). Matches by name
 * or key prefix. With allowRaw, Enter on a hex string that matches nothing
 * picks the raw prefix.
 */
export function RelayCombobox({
  onPick,
  label,
  placeholder = 'Search repeaters by name or key prefix',
  allowRaw = false,
  relaysOnly = true,
  disabled,
}: {
  onPick: (p: ComboPick) => void
  label: string
  placeholder?: string
  allowRaw?: boolean
  relaysOnly?: boolean
  disabled?: boolean
}) {
  const { data } = useAllContacts()
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const listId = useId()
  const inputId = useId()

  const relays = useMemo(() => (data ?? []).filter((c) => !relaysOnly || c.type === 2 || c.type === 3), [data, relaysOnly])
  const matches = useMemo(() => {
    const s = q.trim().toLowerCase()
    const list = s ? relays.filter((c) => c.name.toLowerCase().includes(s) || c.public_key.startsWith(s)) : relays
    return [...list].sort((a, b) => b.last_seen - a.last_seen).slice(0, 12)
  }, [q, relays])

  const rawHex = q.trim().toLowerCase()
  const rawValid = allowRaw && rawHex.length >= 2 && rawHex.length % 2 === 0 && /^[0-9a-f]+$/.test(rawHex)

  const pick = (p: ComboPick) => {
    onPick(p)
    setQ('')
    setActive(0)
    setOpen(false)
  }

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setOpen(true)
      setActive((a) => Math.min(matches.length - 1, a + 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => Math.max(0, a - 1))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (open && matches[active]) pick({ contact: matches[active] })
      else if (rawValid) pick({ raw: rawHex })
    } else if (e.key === 'Escape') {
      setOpen(false)
    }
  }

  return (
    <div className="relative">
      <label htmlFor={inputId} className="sr-only">
        {label}
      </label>
      <input
        id={inputId}
        role="combobox"
        aria-expanded={open && matches.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && matches[active] ? `${listId}-${active}` : undefined}
        className={inputClass}
        value={q}
        disabled={disabled}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => {
          setQ(e.target.value)
          setOpen(true)
          setActive(0)
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={onKey}
      />
      {open && (matches.length > 0 || rawValid) && (
        <ul id={listId} role="listbox" aria-label={label} className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-md border border-zinc-700 bg-zinc-900 py-1 shadow-xl">
          {matches.map((c, i) => (
            <li
              key={c.public_key}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault()
                pick({ contact: c })
              }}
              onMouseEnter={() => setActive(i)}
              className={clsx('flex cursor-pointer items-center gap-2 px-2.5 py-1.5 text-sm', i === active ? 'bg-zinc-800 text-zinc-100' : 'text-zinc-300')}
            >
              <span aria-hidden="true" className="h-2 w-2 shrink-0 rounded-full" style={{ background: NODE_COLOR[typeNameOf(c.type)] }} />
              <span className="min-w-0 flex-1 truncate">{c.name || '(unnamed)'}</span>
              <span className="font-mono text-[11px] text-zinc-500">{c.public_key.slice(0, 8)}</span>
              <span className="text-[11px] text-zinc-500">{typeLabel(c.type)}</span>
            </li>
          ))}
          {rawValid && (
            <li
              role="option"
              aria-selected={false}
              onMouseDown={(e) => {
                e.preventDefault()
                pick({ raw: rawHex })
              }}
              className="cursor-pointer px-2.5 py-1.5 text-sm text-zinc-300 hover:bg-zinc-800"
            >
              Use raw prefix <span className="font-mono text-emerald-300">{rawHex}</span>
            </li>
          )}
        </ul>
      )}
    </div>
  )
}
