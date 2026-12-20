// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../../../api/client'
import { qk } from '../../../../api/queryKeys'
import type { TraceRequest, TraceResult } from '../../../../api/types'
import { requestKey } from '../useInFlight'
import { idleLoop, type LoopState, type StopReason } from './loopMachine'
import { AimLoopRunner, type Outcome } from './loopRunner'

/**
 * Runs the paced loop for the view's lifetime. Each trace goes through
 * POST /diag/trace (so the server's pacing applies) as a mutation keyed with
 * requestKey, which makes the route strip animate. The loop stops when the
 * view unmounts and when the tab is hidden.
 */
export function useAimLoop(contactKey: string, request: () => TraceRequest | null, onTrace: (res: TraceResult | null, outcome: Outcome) => void) {
  const qc = useQueryClient()
  const [state, setState] = useState<LoopState>(idleLoop)
  const runner = useRef<AimLoopRunner | null>(null)
  const latest = useRef({ request, onTrace })
  useEffect(() => {
    latest.current = { request, onTrace }
  })
  const trace = useMutation({ mutationKey: requestKey(contactKey, 'aiming trace'), mutationFn: (r: TraceRequest) => api.trace(r) })
  const mutate = trace.mutateAsync
  const mutateRef = useRef(mutate)
  useEffect(() => {
    mutateRef.current = mutate
  })

  useEffect(() => {
    const r = new AimLoopRunner({
      now: () => Date.now(),
      fetchTx: () => qc.fetchQuery({ queryKey: qk.radioTx, queryFn: api.radioTx, staleTime: 0 }),
      sendTrace: async () => {
        const req = latest.current.request()
        if (!req) throw new Error('no trace to send')
        const res = await mutateRef.current(req)
        const outcome: Outcome = res.ok ? 'answered' : 'unanswered'
        latest.current.onTrace(res, outcome)
        return outcome
      },
      onChange: setState,
    })
    runner.current = r
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') r.stop('hidden')
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      r.dispose()
      runner.current = null
    }
  }, [qc])

  const start = useCallback(() => runner.current?.start(), [])
  const stop = useCallback((reason: StopReason = 'operator') => runner.current?.stop(reason), [])
  return { state, start, stop }
}
