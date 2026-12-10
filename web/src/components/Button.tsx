// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import clsx from 'clsx'
import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react'
import { Spinner } from './Spinner'

export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'ghost'
export type ButtonSize = 'xs' | 'sm' | 'md'

const base =
  'inline-flex items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-colors ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500 ' +
  'disabled:cursor-not-allowed disabled:opacity-50'

export const buttonVariants: Record<ButtonVariant, string> = {
  primary: 'bg-emerald-600 text-white hover:bg-emerald-500 disabled:hover:bg-emerald-600',
  secondary: 'bg-zinc-800 text-zinc-100 ring-1 ring-inset ring-zinc-700 hover:bg-zinc-700 disabled:hover:bg-zinc-800',
  danger: 'bg-red-600/10 text-red-300 ring-1 ring-inset ring-red-500/40 hover:bg-red-600/20 disabled:hover:bg-red-600/10',
  ghost: 'text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100',
}

export const buttonSizes: Record<ButtonSize, string> = {
  xs: 'h-6 px-2 text-xs',
  sm: 'h-7 px-2.5 text-xs',
  md: 'h-8 px-3 text-sm',
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean
  icon?: ReactNode
  ref?: Ref<HTMLButtonElement>
}

export function Button({ variant = 'secondary', size = 'md', loading, icon, className, children, disabled, type = 'button', ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      className={clsx(base, buttonVariants[variant], buttonSizes[size], className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <Spinner size="xs" /> : icon}
      {children}
    </button>
  )
}

/** Square icon-only button; `label` is required for screen readers. */
export function IconButton({ label, className, size = 'sm', variant = 'ghost', ...rest }: ButtonProps & { label: string }) {
  return (
    <Button
      aria-label={label}
      title={rest.title ?? label}
      variant={variant}
      size={size}
      className={clsx(size === 'xs' ? 'w-6 px-0' : size === 'sm' ? 'w-7 px-0' : 'w-8 px-0', className)}
      {...rest}
    />
  )
}
