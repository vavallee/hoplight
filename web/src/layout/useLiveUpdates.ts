// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { qk } from '../api/queryKeys'
import { applyEvent } from '../api/wsCache'
import { wsClient } from '../api/ws'
import type { LogEventData } from '../api/types'
import { useToast } from '../components/Toast'

/** Starts the shared WebSocket for the signed-in session and folds events
 * into the query cache. */
export function useLiveUpdates() {
  const qc = useQueryClient()
  const toast = useToast()
  useEffect(() => {
    const unsub = wsClient.subscribe((e) => {
      applyEvent(qc, e)
      if (e.type === 'log') {
        const d = e.data as LogEventData
        if (d.level === 'warn' || d.level === 'error') toast.warn('Radio', d.msg)
      }
    })
    wsClient.onReconnect = () => {
      // Events may have been missed while disconnected: refetch what is on screen.
      void qc.invalidateQueries({ refetchType: 'active', predicate: (q) => q.queryKey[0] !== 'live' && q.queryKey[0] !== 'repeater' })
    }
    // Repeated upgrade failures usually mean the session expired; re-checking
    // /auth/me triggers the client's 401 redirect.
    wsClient.onRepeatedFailure = () => {
      void qc.invalidateQueries({ queryKey: qk.me })
    }
    wsClient.start()
    return () => {
      unsub()
      wsClient.onReconnect = null
      wsClient.onRepeatedFailure = null
      wsClient.stop()
    }
  }, [qc, toast])
}
