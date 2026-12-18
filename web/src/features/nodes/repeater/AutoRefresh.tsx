// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useQueryClient } from '@tanstack/react-query'
import { RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api } from '../../../api/client'
import { qk } from '../../../api/queryKeys'
import type { Contact } from '../../../api/types'
import { useCan } from '../../../auth/AuthContext'
import { Checkbox, Select } from '../../../components/Field'
import { RelativeTime } from '../../../components/RelativeTime'
import { errorMessage } from '../../../components/Toast'

const STORE = 'hoplight.repeaterAutoRefresh'

/** Intervals in minutes; 0 is off. */
const INTERVALS = [0, 1, 5, 15, 30]

/** Asking the repeater transmits on a shared mesh: never more often than this. */
export const MIN_REQUEST_MINUTES = 5

interface Settings {
  minutes: number
  request: boolean
}

function load(): Settings {
  try {
    const s = JSON.parse(localStorage.getItem(STORE) ?? '{}') as Partial<Settings>
    return { minutes: INTERVALS.includes(s.minutes ?? 0) ? (s.minutes ?? 0) : 0, request: s.request === true }
  } catch {
    return { minutes: 0, request: false }
  }
}

/**
 * Auto refresh for a repeater's page. Every interval it reloads what
 * HopLight has stored (status history, telemetry, links, neighbours), which
 * transmits nothing. Optionally it also asks the repeater for its status over
 * the mesh, at most every MIN_REQUEST_MINUTES. Nothing runs while the browser
 * tab is hidden, so a forgotten tab does not keep transmitting. The choice is
 * kept in this browser.
 */
export function AutoRefresh({ contact }: { contact: Contact }) {
  const key = contact.public_key
  const qc = useQueryClient()
  const canRequest = useCan()('network:diagnose')
  const [s, setS] = useState<Settings>(load)
  const [last, setLast] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)
  const request = s.request && canRequest && s.minutes >= MIN_REQUEST_MINUTES

  useEffect(() => {
    localStorage.setItem(STORE, JSON.stringify(s))
  }, [s])

  useEffect(() => {
    if (!s.minutes) return
    const tick = async () => {
      if (document.visibilityState !== 'visible' || busy.current) return
      busy.current = true
      try {
        if (request) {
          try {
            const st = await api.repeaterStatus(key)
            qc.setQueryData(qk.repeaterStatus(key), st)
            setError(null)
          } catch (e) {
            setError(errorMessage(e))
          }
        }
        await qc.invalidateQueries({ queryKey: ['contacts'], predicate: (q) => q.queryKey.includes(key) })
        setLast(Date.now())
      } finally {
        busy.current = false
      }
    }
    const id = window.setInterval(() => void tick(), s.minutes * 60_000)
    return () => window.clearInterval(id)
  }, [s.minutes, request, key, qc])

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-400">
      <label className="flex items-center gap-2">
        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
        Auto refresh
        <Select className="w-24 py-1 text-xs" value={s.minutes} onChange={(e) => setS({ ...s, minutes: Number(e.target.value) })} aria-label="Auto refresh interval">
          {INTERVALS.map((m) => (
            <option key={m} value={m}>
              {m === 0 ? 'Off' : `${m} min`}
            </option>
          ))}
        </Select>
      </label>
      <Checkbox
        label="Also ask the repeater for status"
        checked={s.request && canRequest}
        disabled={!canRequest || !s.minutes || s.minutes < MIN_REQUEST_MINUTES}
        onChange={(v) => setS({ ...s, request: v })}
        title={
          !canRequest
            ? 'Needs the network:diagnose permission'
            : `Transmits a status request on the mesh each time; needs an interval of ${MIN_REQUEST_MINUTES} min or more`
        }
      />
      {s.minutes > 0 && (
        <span>
          {last ? (
            <>
              Refreshed <RelativeTime ms={last} />
            </>
          ) : (
            `Every ${s.minutes} min while this tab is open`
          )}
          {request ? ', with a status request' : ', stored data only'}
        </span>
      )}
      {error && <span className="text-red-400">Status request failed: {error}</span>}
    </div>
  )
}
