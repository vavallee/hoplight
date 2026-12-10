// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import clsx from 'clsx'
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react'
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react'
import { ApiError } from '../api/client'

type Tone = 'success' | 'error' | 'info' | 'warn'

interface ToastItem {
  id: number
  tone: Tone
  title: string
  detail?: string
}

export interface ToastApi {
  success: (title: string, detail?: string) => void
  error: (title: string, detail?: unknown) => void
  info: (title: string, detail?: string) => void
  warn: (title: string, detail?: string) => void
}

const Ctx = createContext<ToastApi | null>(null)

export function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return err.message
  if (err instanceof Error) return err.message
  if (typeof err === 'string') return err
  return 'Unexpected error'
}

const icons = { success: CheckCircle2, error: XCircle, info: Info, warn: AlertTriangle }
const colors = { success: 'text-emerald-400', error: 'text-red-400', info: 'text-sky-400', warn: 'text-amber-400' }

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])
  const seq = useRef(0)
  const dismiss = useCallback((id: number) => setItems((xs) => xs.filter((x) => x.id !== id)), [])
  const push = useCallback(
    (tone: Tone, title: string, detail?: string) => {
      const id = ++seq.current
      setItems((xs) => [...xs.slice(-4), { id, tone, title, detail }])
      setTimeout(() => dismiss(id), tone === 'error' ? 8000 : 4000)
    },
    [dismiss],
  )
  const api = useMemo<ToastApi>(
    () => ({
      success: (t, d) => push('success', t, d),
      error: (t, d) => push('error', t, d === undefined ? undefined : errorMessage(d)),
      info: (t, d) => push('info', t, d),
      warn: (t, d) => push('warn', t, d),
    }),
    [push],
  )
  return (
    <Ctx.Provider value={api}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed right-4 bottom-4 z-[60] flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2">
        {items.map((t) => {
          const Icon = icons[t.tone]
          return (
            <div key={t.id} role={t.tone === 'error' ? 'alert' : 'status'} className="pointer-events-auto flex items-start gap-2 rounded-lg border border-zinc-800 bg-zinc-900 p-3 shadow-xl">
              <Icon className={clsx('mt-0.5 h-4 w-4 shrink-0', colors[t.tone])} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-zinc-100">{t.title}</p>
                {t.detail && <p className="mt-0.5 text-xs break-words text-zinc-400">{t.detail}</p>}
              </div>
              <button type="button" onClick={() => dismiss(t.id)} aria-label="Dismiss" className="rounded p-0.5 text-zinc-500 hover:text-zinc-200">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )
        })}
      </div>
    </Ctx.Provider>
  )
}

export function useToast(): ToastApi {
  const v = useContext(Ctx)
  if (!v) throw new Error('useToast outside ToastProvider')
  return v
}
