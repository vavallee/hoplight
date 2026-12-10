// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import clsx from 'clsx'
import { Check, Copy } from 'lucide-react'
import { useState } from 'react'

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

/**
 * Monospace key/prefix with a copy button. Shows `chars` leading characters
 * by default; the full value is in the tooltip and is what gets copied.
 */
export function KeyPrefix({ value, chars = 12, className, full }: { value: string; chars?: number; className?: string; full?: boolean }) {
  const [copied, setCopied] = useState(false)
  if (!value) return <span className="text-zinc-500">—</span>
  const shown = full || value.length <= chars ? value : `${value.slice(0, chars)}…`
  return (
    <span className={clsx('inline-flex min-w-0 items-center gap-1 font-mono text-xs text-zinc-300', className)}>
      <span className={clsx(full ? 'break-all' : 'truncate')} title={value}>
        {shown}
      </span>
      <button
        type="button"
        onClick={async (e) => {
          e.stopPropagation()
          if (await copyToClipboard(value)) {
            setCopied(true)
            setTimeout(() => setCopied(false), 1200)
          }
        }}
        className="shrink-0 rounded p-0.5 text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200"
        aria-label={copied ? 'Copied' : `Copy ${value}`}
        title={copied ? 'Copied' : 'Copy'}
      >
        {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
      </button>
    </span>
  )
}

export function CopyButton({ value, label = 'Copy', className }: { value: string; label?: string; className?: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      className={clsx('inline-flex h-7 items-center gap-1 rounded-md bg-zinc-800 px-2.5 text-xs font-medium text-zinc-100 ring-1 ring-inset ring-zinc-700 hover:bg-zinc-700', className)}
      onClick={async () => {
        if (await copyToClipboard(value)) {
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        }
      }}
    >
      {copied ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
      {copied ? 'Copied' : label}
    </button>
  )
}
