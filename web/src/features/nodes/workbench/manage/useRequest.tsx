// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import type { Contact } from '../../../../api/types'
import { requestKey } from '../useInFlight'
import { requestCall } from './cliSession'

/**
 * A request button's mutation: keyed with requestKey (so the route strip
 * animates), logs in with the saved password when needed, waits out the
 * transmit allowance, and exposes `phase`, what it is waiting for ("" when
 * nothing). Show it with <RequestPhase text={phase} />.
 */
export function useRequest<T, V = void>(
  contact: Pick<Contact, 'public_key' | 'has_saved_password'>,
  what: string,
  send: (v: V) => Promise<T>,
  o: { onSuccess?: (data: T, v: V) => void; onError?: (e: unknown, v: V) => void; login?: boolean } = {},
) {
  const [phase, setPhase] = useState('')
  const m = useMutation<T, Error, V>({
    mutationKey: requestKey(contact.public_key, what),
    mutationFn: (v) => requestCall(contact, () => send(v), { onPhase: setPhase, login: o.login }),
    onSuccess: o.onSuccess,
    onError: o.onError,
    onSettled: () => setPhase(''),
  })
  return { ...m, phase }
}

/** What a request is waiting for, in words; nothing when idle. */
export function RequestPhase({ text }: { text: string }) {
  return (
    <p role="status" aria-live="polite" className={text ? 'text-xs text-amber-300' : 'sr-only'}>
      {text ? `${text}…` : ''}
    </p>
  )
}
