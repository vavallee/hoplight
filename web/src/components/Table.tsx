// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import clsx from 'clsx'
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import { useLayoutEffect, useRef, type HTMLAttributes, type ReactNode, type TdHTMLAttributes, type ThHTMLAttributes } from 'react'

/**
 * Table primitives with a sticky header. Wrap in <TableContainer> which owns
 * the scroll area (set maxHeight to bound it; the header sticks inside).
 */
export function TableContainer({ children, className, maxHeight, label }: { children: ReactNode; className?: string; maxHeight?: string; label?: string }) {
  return (
    <div className={clsx('overflow-auto', className)} style={maxHeight ? { maxHeight } : undefined} role="region" aria-label={label} tabIndex={label ? 0 : undefined}>
      {children}
    </div>
  )
}

/** Copy each column heading onto its cells, for the stacked narrow layout. */
function labelCells(table: HTMLTableElement | null) {
  if (!table) return
  const heads = [...table.querySelectorAll('thead th')].map((th) => {
    // A heading only for screen readers names a column that needs no label.
    const hidden = th.querySelector('.sr-only')?.textContent ?? ''
    return (th.textContent ?? '').replace(hidden, '').trim()
  })
  for (const row of table.querySelectorAll('tbody tr')) {
    ;[...row.children].forEach((cell, i) => {
      // A cell spanning the row (a message such as "no results") gets none.
      const label = cell.getAttribute('colspan') ? '' : heads[i]
      if (label) cell.setAttribute('data-label', label)
      else cell.removeAttribute('data-label')
    })
  }
}

export function Table({ children, className, ...rest }: HTMLAttributes<HTMLTableElement>) {
  const ref = useRef<HTMLTableElement>(null)
  // Rows can change without this component re-rendering with new props.
  useLayoutEffect(() => labelCells(ref.current))
  return (
    <table ref={ref} className={clsx('stack w-full border-separate border-spacing-0 text-left text-sm', className)} {...rest}>
      {children}
    </table>
  )
}

export function THead({ children }: { children: ReactNode }) {
  return <thead className="sticky top-0 z-10 bg-zinc-900">{children}</thead>
}

export function TBody({ children }: { children: ReactNode }) {
  return <tbody>{children}</tbody>
}

export function Th({ children, className, ...rest }: ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th scope="col" className={clsx('border-b border-zinc-800 px-3 py-2 text-xs font-medium tracking-wide whitespace-nowrap text-zinc-400 uppercase', className)} {...rest}>
      {children}
    </th>
  )
}

export type SortDir = 'asc' | 'desc'

export function SortTh<K extends string>({ children, sortKey, sort, onSort, className }: { children: ReactNode; sortKey: K; sort: { key: K; dir: SortDir }; onSort: (k: K) => void; className?: string }) {
  const active = sort.key === sortKey
  const Icon = !active ? ArrowUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown
  return (
    <Th className={className} aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" onClick={() => onSort(sortKey)} className={clsx('inline-flex items-center gap-1 uppercase hover:text-zinc-200', active && 'text-zinc-200')}>
        {children}
        <Icon className="h-3 w-3" aria-hidden="true" />
      </button>
    </Th>
  )
}

export function Tr({ children, className, onClick, selected, ...rest }: HTMLAttributes<HTMLTableRowElement> & { selected?: boolean }) {
  return (
    <tr
      className={clsx('group', onClick && 'cursor-pointer', selected ? 'bg-emerald-950/40' : 'hover:bg-zinc-800/50', className)}
      onClick={onClick}
      onKeyDown={
        onClick
          ? (e) => {
              if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) {
                e.preventDefault()
                onClick(e as unknown as React.MouseEvent<HTMLTableRowElement>)
              }
            }
          : undefined
      }
      tabIndex={onClick ? 0 : undefined}
      {...rest}
    >
      {children}
    </tr>
  )
}

export function Td({ children, className, ...rest }: TdHTMLAttributes<HTMLTableCellElement>) {
  return (
    <td className={clsx('border-b border-zinc-800/70 px-3 py-1.5 align-middle text-zinc-200', className)} {...rest}>
      {children}
    </td>
  )
}

/** Generic toggle helper for sortable columns. */
export function nextSort<K extends string>(cur: { key: K; dir: SortDir }, key: K, defaultDir: SortDir = 'desc'): { key: K; dir: SortDir } {
  if (cur.key !== key) return { key, dir: defaultDir }
  return { key, dir: cur.dir === 'asc' ? 'desc' : 'asc' }
}

export function compareValues(a: unknown, b: unknown): number {
  if (a === b) return 0
  if (a === null || a === undefined) return 1
  if (b === null || b === undefined) return -1
  if (typeof a === 'number' && typeof b === 'number') return a - b
  if (typeof a === 'boolean' && typeof b === 'boolean') return a === b ? 0 : a ? -1 : 1
  return String(a).localeCompare(String(b), undefined, { sensitivity: 'base', numeric: true })
}
