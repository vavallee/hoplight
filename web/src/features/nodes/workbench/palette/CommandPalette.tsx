// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Command as CommandIcon } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router'
import { api } from '../../../../api/client'
import { useAllContacts, useContactIndex } from '../../../../api/hooks'
import { qk } from '../../../../api/queryKeys'
import { txPacing, type Contact } from '../../../../api/types'
import { useCan } from '../../../../auth/AuthContext'
import { useToast } from '../../../../components/Toast'
import { useRequest } from '../manage/useRequest'
import { MarkerForm } from '../MarkerForm'
import { useInFlight } from '../useInFlight'
import { useWorkbenchRange } from '../page/useWorkbenchRange'
import { useWorkbenchState, VIEWS, type WorkbenchView } from '../useWorkbenchState'
import { buildCommands, type Gating } from './commands'
import { PaletteView } from './PaletteView'
import { traceHashSize } from '../traceHash'

const isEditable = (t: EventTarget | null) => {
  const el = t as HTMLElement | null
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))
}

/**
 * The palette for one repeater: the button in the page and the Ctrl+K (Cmd+K)
 * shortcut open it. Its transmitting commands use the same requests, with the
 * same keys, as the buttons in the views, so the route strip animates, they log
 * in with the saved password and they wait for the transmit allowance.
 */
export function CommandPalette({ contact, views }: { contact: Contact; views: { id: WorkbenchView; label: string }[] }) {
  const key = contact.public_key
  const can = useCan()
  const qc = useQueryClient()
  const toast = useToast()
  const navigate = useNavigate()
  const idx = useContactIndex()
  const all = useAllContacts()
  const { state, set } = useWorkbenchState()
  const { sinceHours } = useWorkbenchRange()
  const [open, setOpen] = useState(false)
  const [marking, setMarking] = useState(false)
  const flight = useInFlight(key)

  const links = useQuery({ queryKey: qk.contactLinks(key, `${sinceHours}h`), queryFn: () => api.contactLinks(key, `${sinceHours}h`), refetchInterval: 60_000 })
  const stored = useQuery({ queryKey: qk.storedNeighbours(key), queryFn: () => api.storedNeighbours(key) })
  const reach = useQuery({ queryKey: qk.contactReachability(key), queryFn: () => api.contactReachability(key), refetchInterval: 60_000 })
  const tx = useQuery({ queryKey: qk.radioTx, queryFn: api.radioTx, refetchInterval: 15_000 })

  const neighbours = useMemo(() => {
    const keys = new Set<string>()
    for (const s of links.data ?? []) if (s.route === 'direct' && s.peer) keys.add(idx.resolve(s.peer)?.public_key.toLowerCase() ?? s.peer)
    for (const n of stored.data ?? []) keys.add(idx.resolve(n.neighbor)?.public_key.toLowerCase() ?? n.neighbor)
    return [...keys].map((k) => ({ key: k, name: idx.byKey.get(k)?.name || idx.resolve(k)?.name || k.slice(0, 8) })).sort((a, b) => a.name.localeCompare(b.name))
  }, [links.data, stored.data, idx])
  const repeaters = useMemo(() => (all.data ?? []).filter((c) => c.type_name === 'repeater').map((c) => ({ key: c.public_key, name: c.name || c.public_key.slice(0, 8) })).sort((a, b) => a.name.localeCompare(b.name)), [all.data])

  const refresh = useCallback(() => {
    void qc.invalidateQueries({ queryKey: qk.contactReachability(key) })
    void qc.invalidateQueries({ queryKey: ['contacts', 'links', key] })
    void qc.invalidateQueries({ queryKey: qk.diagPolicy })
  }, [qc, key])
  const hs = traceHashSize(reach.data?.hash_size ?? 1)
  const status = useRequest(contact, 'status request', () => api.repeaterStatus(key), {
    onSuccess: (s) => {
      qc.setQueryData(qk.repeaterStatus(key), s)
      void qc.invalidateQueries({ queryKey: qk.contactHistory(key, 'status') })
      toast.success('Status received')
      refresh()
    },
    onError: (e) => toast.error('Status request failed', e),
  })
  const fetchN = useRequest(contact, 'neighbour fetch', () => api.fetchNeighbours(key), {
    onSuccess: (ns) => {
      qc.setQueryData(qk.storedNeighbours(key), ns)
      void qc.invalidateQueries({ queryKey: qk.networkNeighbours })
      toast.success('Neighbour table fetched', `${ns.length} entries`)
      refresh()
    },
    onError: (e) => toast.error('Neighbour fetch failed', e),
  })
  const clock = useRequest(contact, 'clock sync', () => api.repeaterCli(key, 'clock sync'), {
    onSuccess: (r) => {
      toast.success('Clock sync sent', r.reply || undefined)
      refresh()
    },
    onError: (e) => toast.error('Clock sync failed', e),
  })
  const trace = useRequest(contact, 'trace', (peer: string) => api.trace({ hops: [key.slice(0, hs * 2), peer.slice(0, hs * 2), key.slice(0, hs * 2)], hash_size: hs, target: peer, via: [] }), {
    login: false,
    onSuccess: (res) => {
      if (res.ok) toast.success('Trace returned', `${res.snrs?.length ?? 0} legs measured in ${res.duration_ms} ms`)
      else toast.error('Trace did not return', res.error ?? 'No reply')
      refresh()
    },
    onError: (e) => toast.error('Trace failed', e),
  })

  // A request that has to wait for its slot says so, even when it was started from the palette.
  const waiting = status.phase || fetchN.phase || clock.phase || trace.phase
  useEffect(() => {
    if (waiting) toast.info(waiting)
  }, [waiting]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setOpen((o) => !o)
      } else if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !isEditable(e.target) && !document.querySelector('[aria-modal="true"]')) {
        e.preventDefault()
        setOpen(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const commands = useMemo(
    () =>
      buildCommands({
        repeaterName: contact.name || key.slice(0, 8),
        views,
        hasAim: (VIEWS as readonly string[]).includes('aim'),
        neighbours,
        repeaters,
        currentKey: key,
        canTrace: reach.data !== undefined && reach.data.public_key.length >= hs * 2,
        inFlight: flight.active,
        go: {
          view: (id) => set({ view: id as WorkbenchView }),
          select: (k) => {
            set({ view: 'links', sel: k })
            const focus = (n: number) => {
              const row = document.querySelector<HTMLElement>(`[data-neighbour="${CSS.escape(k)}"]`)
              if (row) {
                row.scrollIntoView?.({ block: 'center' })
                row.querySelector<HTMLElement>('button')?.focus()
              } else if (n > 0) setTimeout(() => focus(n - 1), 120)
            }
            setTimeout(() => focus(8), 60)
          },
          openRepeater: (k) => {
            const p = new URLSearchParams()
            if (state.range !== '7d') p.set('range', state.range)
            if (state.from !== null) p.set('from', String(state.from))
            if (state.to !== null) p.set('to', String(state.to))
            navigate(`/nodes/${k}/admin${p.size ? `?${p}` : ''}`)
          },
          request: (what, arg) => {
            if (what === 'status') status.mutate()
            else if (what === 'neighbours') fetchN.mutate()
            else if (what === 'clock sync') clock.mutate()
            else if (arg) trace.mutate(arg)
          },
          copyKey: () => {
            navigator.clipboard.writeText(key).then(
              () => toast.success('Public key copied'),
              () => toast.error('Could not copy', 'The browser refused clipboard access'),
            )
          },
          markEvent: () => setMarking(true),
          linkTest: () => navigate(`/diagnostics/link-test?repeater=${key}`),
        },
      }),
    // The mutations' mutate functions are stable; the rest is data.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [contact.name, key, views, neighbours, repeaters, reach.data, hs, flight.active, state.range, state.from, state.to, set, navigate, toast],
  )
  const gating: Gating = useMemo(() => {
    const p = tx.data ? txPacing(tx.data) : null
    return { can, tx: tx.data ? { busy: tx.data.busy, waitMs: p?.next_slot_in_ms ?? 0 } : null }
  }, [can, tx.data])

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-keyshortcuts="Control+K Meta+K"
        title="Commands for this repeater (Ctrl+K or Cmd+K)"
        className="inline-flex min-h-11 items-center gap-2 rounded-md border border-zinc-700 bg-zinc-900 px-3 text-sm font-medium text-zinc-200 hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500 sm:min-h-8 sm:px-2.5 sm:text-xs"
      >
        <CommandIcon className="h-4 w-4" aria-hidden="true" />
        <span>Commands</span>
        <kbd className="hidden rounded border border-zinc-600 px-1 font-mono text-[10px] text-zinc-300 sm:inline">Ctrl K</kbd>
      </button>
      <PaletteView open={open} onClose={() => setOpen(false)} commands={commands} gating={gating} />
      {marking && <MarkerForm contactKey={key} open onClose={() => setMarking(false)} />}
    </>
  )
}
