// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { ChevronLeft, ChevronRight, X } from 'lucide-react'
import { useContactIndex } from '../../api/hooks'
import { Segmented } from '../../components/Field'
import { RelayCombobox } from './RelayCombobox'
import { HASH_SIZES, MAX_PATH_BYTES, type HashSize, validateHops } from './shared'

/**
 * Builds a trace path. Hops are stored as hex prefixes (picked contacts keep
 * 8 bytes so the hash size can change later); they are truncated to the hash
 * size when sent.
 */
export function HopBuilder({
  hops,
  onChange,
  hashSize,
  onHashSize,
}: {
  hops: string[]
  onChange: (h: string[]) => void
  hashSize: HashSize
  onHashSize: (h: HashSize) => void
}) {
  const idx = useContactIndex()
  const error = hops.length ? validateHops(hops, hashSize) : null
  const move = (i: number, d: -1 | 1) => {
    const j = i + d
    if (j < 0 || j >= hops.length) return
    const next = hops.slice()
    ;[next[i], next[j]] = [next[j], next[i]]
    onChange(next)
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className="text-xs font-medium text-zinc-300">Hash size</span>
        <Segmented<HashSize>
          label="Path hash size in bytes"
          value={hashSize}
          onChange={onHashSize}
          options={HASH_SIZES.map((h) => ({ value: h, label: `${h}B`, title: `${h}-byte hop hashes (max ${Math.floor(MAX_PATH_BYTES / h)} hops)` }))}
        />
        <span className="text-xs text-zinc-500">
          {hops.length} / {Math.floor(MAX_PATH_BYTES / hashSize)} hops
        </span>
      </div>
      <RelayCombobox
        label="Add hop"
        allowRaw
        placeholder="Add hop: search repeaters, or type a hex prefix and press Enter"
        onPick={(p) => {
          const h = p.contact ? p.contact.public_key.slice(0, 16) : p.raw
          if (h) onChange([...hops, h])
        }}
      />
      <ol aria-label="Trace path" className="flex min-h-9 flex-wrap items-center gap-1.5 rounded-md border border-dashed border-zinc-800 p-1.5">
        {hops.length === 0 && <li className="px-1 text-xs text-zinc-500">No hops yet. The trace goes out along these relays and comes back.</li>}
        {hops.map((h, i) => {
          const shown = h.slice(0, hashSize * 2)
          const c = idx.resolve(shown)
          const ambiguous = !c && idx.matches(shown).length > 1
          return (
            <li key={`${i}-${h}`} className="inline-flex items-center gap-1 rounded-md bg-zinc-800 py-0.5 pr-0.5 pl-2 text-xs ring-1 ring-zinc-700 ring-inset">
              <span className="text-zinc-500">{i + 1}.</span>
              <span className="font-mono text-emerald-300">{shown}</span>
              <span className={ambiguous ? 'text-amber-300' : 'max-w-32 truncate text-zinc-300'} title={ambiguous ? `${shown} matches ${idx.matches(shown).length} nodes at this hash size` : undefined}>
                {c ? c.name : ambiguous ? 'ambiguous' : ''}
              </span>
              <button type="button" className="rounded p-0.5 text-zinc-400 hover:bg-zinc-700 hover:text-zinc-100 disabled:opacity-30" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move hop ${i + 1} earlier`}>
                <ChevronLeft className="h-3 w-3" />
              </button>
              <button type="button" className="rounded p-0.5 text-zinc-400 hover:bg-zinc-700 hover:text-zinc-100 disabled:opacity-30" onClick={() => move(i, 1)} disabled={i === hops.length - 1} aria-label={`Move hop ${i + 1} later`}>
                <ChevronRight className="h-3 w-3" />
              </button>
              <button type="button" className="rounded p-0.5 text-zinc-400 hover:bg-zinc-700 hover:text-red-300" onClick={() => onChange(hops.filter((_, j) => j !== i))} aria-label={`Remove hop ${i + 1}`}>
                <X className="h-3 w-3" />
              </button>
            </li>
          )
        })}
      </ol>
      {error && (
        <p role="alert" className="text-xs text-amber-400">
          {error}
        </p>
      )}
    </div>
  )
}
