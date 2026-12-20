// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import clsx from 'clsx'
import { useId, type InputHTMLAttributes, type KeyboardEvent, type ReactNode, type Ref, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'

export const inputClass =
  'block w-full rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-sm text-zinc-100 placeholder:text-zinc-400 ' +
  'focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500 disabled:cursor-not-allowed disabled:opacity-50'

export function Input({ className, ref, ...rest }: InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> }) {
  return <input ref={ref} className={clsx(inputClass, className)} {...rest} />
}

export function Textarea({ className, ref, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement> & { ref?: Ref<HTMLTextAreaElement> }) {
  return <textarea ref={ref} className={clsx(inputClass, 'min-h-20', className)} {...rest} />
}

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={clsx(inputClass, 'pr-8', className)} {...rest}>
      {children}
    </select>
  )
}

/** Label + control + hint/error, wired with ids for accessibility. */
export function Field({
  label,
  hint,
  error,
  children,
  className,
}: {
  label: ReactNode
  hint?: ReactNode
  error?: ReactNode
  children: (id: string, describedBy: string | undefined) => ReactNode
  className?: string
}) {
  const id = useId()
  const hintId = hint || error ? `${id}-hint` : undefined
  return (
    <div className={clsx('space-y-1', className)}>
      <label htmlFor={id} className="block text-xs font-medium text-zinc-300">
        {label}
      </label>
      {children(id, hintId)}
      {(error || hint) && (
        <p id={hintId} className={clsx('text-xs', error ? 'text-red-400' : 'text-zinc-400')}>
          {error || hint}
        </p>
      )}
    </div>
  )
}

export function Checkbox({ label, checked, onChange, disabled, hint, title }: { label: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; hint?: ReactNode; title?: string }) {
  const id = useId()
  return (
    <div className="flex items-start gap-2" title={title}>
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-4 w-4 rounded border-zinc-600 bg-zinc-950 accent-emerald-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500"
      />
      <label htmlFor={id} className="text-sm text-zinc-200">
        {label}
        {hint && <span className="block text-xs text-zinc-400">{hint}</span>}
      </label>
    </div>
  )
}

export function Switch({ checked, onChange, label, disabled, title }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean; title?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={title ?? label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="group inline-flex items-center gap-2 rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
    >
      <span className={clsx('relative h-5 w-9 shrink-0 rounded-full transition-colors', checked ? 'bg-emerald-600' : 'bg-zinc-700')}>
        <span className={clsx('absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-white transition-transform', checked && 'translate-x-4')} />
      </span>
    </button>
  )
}

/** Segmented control for small option sets (time windows, hash size). */
export function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  label,
  size = 'sm',
}: {
  value: T
  options: { value: T; label: ReactNode; title?: string }[]
  onChange: (v: T) => void
  label: string
  size?: 'xs' | 'sm'
}) {
  // Radio group keys: only the selected option is a tab stop; arrows move the selection and focus, wrapping.
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const dir = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (!dir) return
    e.preventDefault()
    const i = options.findIndex((o) => o.value === value)
    const next = options[(i + dir + options.length) % options.length]
    if (!next) return
    onChange(next.value)
    const radios = e.currentTarget.querySelectorAll<HTMLElement>('[role=radio]')
    radios[(i + dir + options.length) % options.length]?.focus()
  }
  return (
    <div role="radiogroup" aria-label={label} onKeyDown={onKey} className="inline-flex max-w-full flex-wrap gap-0.5 rounded-md bg-zinc-950 p-0.5 ring-1 ring-inset ring-zinc-700">
      {options.map((o, n) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          tabIndex={o.value === value || (n === 0 && !options.some((x) => x.value === value)) ? 0 : -1}
          title={o.title}
          onClick={() => onChange(o.value)}
          className={clsx(
            'rounded px-2 font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-emerald-500',
            size === 'xs' ? 'h-5 text-[11px]' : 'h-6 text-xs',
            o.value === value ? 'bg-zinc-700 text-zinc-100' : 'text-zinc-400 hover:text-zinc-200',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}
