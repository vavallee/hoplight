// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import clsx from 'clsx'
import { Link } from 'react-router'
import { useContactIndex, useRadio } from '../api/hooks'
import { NODE_COLOR, typeNameOf } from '../lib/nodes'

/**
 * Renders a node by key or hop prefix: the contact name (as a link to its
 * detail page) when the prefix resolves uniquely, else the raw prefix. Names
 * come from the mesh and are rendered as text only.
 */
export function NodeName({ id, link = true, showPrefix = false, className }: { id: string; link?: boolean; showPrefix?: boolean; className?: string }) {
  const idx = useContactIndex()
  const self = useRadio().data?.state?.self
  const prefix = id.toLowerCase()
  // The companion radio is not in its own contact list; match its self key.
  const isSelf = !!self?.public_key && prefix !== '' && self.public_key.startsWith(prefix)
  const matches = idx.matches(id).length + (isSelf ? 1 : 0)
  const c = isSelf ? undefined : idx.resolve(id)
  if (isSelf && matches === 1) {
    const body = (
      <>
        <span aria-hidden="true" className="inline-block h-2 w-2 shrink-0 rounded-full bg-emerald-400" />
        <span className="truncate">{self.name || self.public_key.slice(0, 8)}</span>
        {showPrefix && <span className="font-mono text-[11px] text-zinc-500">{id.slice(0, 8)}</span>}
      </>
    )
    const title = `My radio, ${self.public_key}`
    if (!link) return <span className={clsx('inline-flex min-w-0 items-center gap-1.5', className)} title={title}>{body}</span>
    return (
      <Link to="/radio" className={clsx('inline-flex min-w-0 items-center gap-1.5 text-zinc-100 hover:text-emerald-400 hover:underline', className)} title={title}>
        {body}
      </Link>
    )
  }
  const ambiguous = !c && matches > 1
  if (!c) {
    return (
      <span className={clsx('font-mono text-xs', ambiguous ? 'text-amber-300' : 'text-zinc-400', className)} title={ambiguous ? `Prefix ${id} matches ${matches} nodes` : `Unknown node ${id}`}>
        {id}
        {ambiguous && '?'}
      </span>
    )
  }
  const dot = <span aria-hidden="true" className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ background: NODE_COLOR[typeNameOf(c.type)] }} />
  const body = (
    <>
      {dot}
      <span className="truncate">{c.name || c.public_key.slice(0, 8)}</span>
      {showPrefix && <span className="font-mono text-[11px] text-zinc-500">{id.slice(0, 8)}</span>}
    </>
  )
  if (!link) return <span className={clsx('inline-flex min-w-0 items-center gap-1.5', className)} title={c.public_key}>{body}</span>
  return (
    <Link to={`/nodes/${c.public_key}`} className={clsx('inline-flex min-w-0 items-center gap-1.5 text-zinc-100 hover:text-emerald-400 hover:underline', className)} title={c.public_key}>
      {body}
    </Link>
  )
}

/** A hop path rendered as resolved names separated by arrows. */
export function HopPath({ hops, empty = 'direct', link = true, showPrefix = false }: { hops: string[]; empty?: string; link?: boolean; showPrefix?: boolean }) {
  if (hops.length === 0) return <span className="text-xs text-zinc-500">{empty}</span>
  return (
    <span className="inline-flex flex-wrap items-center gap-x-1 gap-y-0.5">
      {hops.map((h, i) => (
        <span key={i} className="inline-flex items-center gap-1">
          {i > 0 && <span className="text-zinc-600" aria-hidden="true">→</span>}
          <NodeName id={h} link={link} showPrefix={showPrefix} />
        </span>
      ))}
    </span>
  )
}
