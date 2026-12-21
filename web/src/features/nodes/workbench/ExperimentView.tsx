// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { api } from '../../../api/client'
import { qk } from '../../../api/queryKeys'
import type { Contact, LinkSample, RepeaterStatus } from '../../../api/types'
import { Crosshair } from 'lucide-react'
import { Gate } from '../../../auth/Gate'
import { Button } from '../../../components/Button'
import { Card } from '../../../components/Card'
import { ErrorBox } from '../../../components/ErrorBox'
import { Field, Select } from '../../../components/Field'
import { marginDb } from '../../../lib/loraLimits'
import { statusRows, type Row } from '../repeater/historySeries'
import { StatusCard } from '../repeater/StatusCard'
import { TelemetryCard } from '../repeater/TelemetryCard'
import { ChangeTable } from './ChangeTable'
import { CompareBar, type HoursWarning } from './CompareBar'
import { CompareChart } from './CompareChart'
import { describeDifference, gainedLost, hoursMix, localHour, neighbourChanges, sharedHours, statusDifference, type CompareOpts, type Difference, type Win } from './compare'
import { Heatmaps } from './Heatmaps'
import { useMarkers } from './markerHooks'
import { MarkerBar } from './MarkerBar'
import { overlayBucket, overlayRows } from './overlay'
import { RunList } from './RunList'
import { heatRange } from './page/range'
import { useWorkbenchRange } from './page/useWorkbenchRange'
import { usePeerLabel } from './usePeerLabel'
import { useWorkbenchState } from './useWorkbenchState'
import { defaultSetup, resolveWindows, windowProblem, type WindowSetup } from './windows'

const H = 3_600_000
const D = 24 * H
const LIMIT = 20000

type Sample = { ts: number; v: number }

/** Margin samples of one neighbour in one direction, restricted to the hours in `opts`. */
function peerMargins(links: LinkSample[], peer: string, dir: 'rx_snr' | 'tx_snr', w: Win, opts: CompareOpts): Sample[] {
  return links.flatMap((l) => {
    if (l.peer !== peer || l.ts < w.from || l.ts >= w.to || (opts.hours && !opts.hours.has(localHour(l.ts)))) return []
    const m = marginDb(l[dir], l.sf)
    return m === null ? [] : [{ ts: l.ts, v: m }]
  })
}

function rowSamples(rows: Row[], key: string, w: Win, opts: CompareOpts): Sample[] {
  return rows.flatMap((r) => (typeof r[key] === 'number' && r.ts >= w.from && r.ts < w.to && (!opts.hours || opts.hours.has(localHour(r.ts))) ? [{ ts: r.ts, v: r[key] as number }] : []))
}

const WORDS_MARGIN = { up: 'stronger', down: 'weaker' }

/**
 * The Experiment view: decide whether a change helped. Markers record what
 * changed and when; two windows (before and after) are compared figure by
 * figure and each difference is stated as larger than the scatter or within
 * it; heatmaps show what depends on the hour of day; past link tests and
 * traces for this repeater are listed. Nothing here transmits.
 */
export function ExperimentView({ contact }: { contact: Contact }) {
  const key = contact.public_key
  const self = contact.name || key.slice(0, 8)
  const { state, set } = useWorkbenchState()
  const label = usePeerLabel()
  const [now] = useState(() => Date.now())
  const markersQ = useMarkers(key)
  const markers = useMemo(() => markersQ.data ?? [], [markersQ.data])
  const [override, setOverride] = useState<WindowSetup | null>(null)
  const setup = override ?? defaultSetup(markers, now)
  const wins = resolveWindows(setup, markers, now)
  const problem = wins ? (windowProblem(wins.a, 'A') ?? windowProblem(wins.b, 'B')) : null
  const pageRange = useWorkbenchRange().range
  const heat = useMemo(() => heatRange(pageRange), [pageRange])

  // Fetch from the earliest window start, and at least as far back as the heatmaps reach.
  const earliest = wins ? Math.min(wins.a.from, wins.b.from) : now - 14 * D
  const needMs = Math.max(now - heat.from, now - earliest) + H
  const since = `${Math.min(24 * 365, Math.ceil(needMs / H))}h`
  const status = useQuery({ queryKey: [...qk.contactHistory(key, 'status'), since, LIMIT], queryFn: () => api.contactHistory<RepeaterStatus>(key, 'status', since, LIMIT), refetchInterval: 5 * 60_000 })
  const links = useQuery({ queryKey: qk.contactLinks(key, since), queryFn: () => api.contactLinks(key, since), refetchInterval: 5 * 60_000 })
  const rows = useMemo(() => statusRows(status.data ?? []), [status.data])
  const allLinks = useMemo(() => links.data ?? [], [links.data])

  const warning: HoursWarning | null = useMemo(() => {
    if (!wins || problem) return null
    const times = (w: Win) => [...allLinks.filter((l) => l.ts >= w.from && l.ts < w.to).map((l) => l.ts), ...rows.filter((r) => r.ts >= w.from && r.ts < w.to).map((r) => r.ts)]
    const ta = times(wins.a)
    const tb = times(wins.b)
    const mixA = hoursMix(ta)
    const mixB = hoursMix(tb)
    return { mixA, mixB, differs: mixA !== null && mixB !== null && Math.abs(mixA - mixB) > 0.25, shared: sharedHours(ta, tb, localHour, 2) }
  }, [wins, problem, allLinks, rows])
  const opts: CompareOpts = useMemo(() => (setup.sameHours && warning ? { hours: warning.shared } : {}), [setup.sameHours, warning])

  const changes = useMemo(() => (wins && !problem ? neighbourChanges(allLinks, wins.a, wins.b, opts) : []), [wins, problem, allLinks, opts])
  const { gained, lost } = gainedLost(changes)
  const peers = useMemo(() => [...new Set(allLinks.map((l) => l.peer).filter(Boolean))].sort((a, b) => label(a).localeCompare(label(b))), [allLinks, label])
  // Chart the neighbour that moved most when none is chosen.
  const biggest = [...changes].sort((x, y) => Math.abs(y.rx.diff ?? 0) - Math.abs(x.rx.diff ?? 0))[0]?.peer ?? null
  const peer = state.sel && changes.some((c) => c.peer === state.sel) ? state.sel : (biggest ?? peers[0] ?? null)
  const sel = changes.find((c) => c.peer === peer)

  const noData = !status.isLoading && !links.isLoading && rows.length === 0 && allLinks.length === 0
  const overlay = (a: Sample[], b: Sample[]) => (wins ? overlayRows(a, wins.a, b, wins.b, overlayBucket(Math.max(wins.a.to - wins.a.from, wins.b.to - wins.b.from))) : [])

  const figure = (k: string, title: string, hint: string, unit: string, digits: number) => {
    if (!wins) return null
    const d: Difference = statusDifference(rows, k, wins.a, wins.b, opts)
    return (
      <CompareChart
        key={k}
        title={title}
        hint={hint}
        unit={unit}
        digits={digits}
        rows={overlay(rowSamples(rows, k, wins.a, opts), rowSamples(rows, k, wins.b, opts))}
        winA={wins.a}
        winB={wins.b}
        diff={d}
        statement={describeDifference(d, unit, undefined, digits)}
        markers={markers}
      />
    )
  }
  const linkChart = (dir: 'rx_snr' | 'tx_snr') => {
    if (!wins || !peer || !sel) return null
    const d = dir === 'rx_snr' ? sel.rx : sel.tx
    return (
      <CompareChart
        key={dir}
        title={dir === 'rx_snr' ? `${self} hears ${label(peer)}` : `${label(peer)} hears ${self}`}
        hint="Margin over the decode limit; higher is a stronger link"
        unit="dB"
        digits={1}
        rows={overlay(peerMargins(allLinks, peer, dir, wins.a, opts), peerMargins(allLinks, peer, dir, wins.b, opts))}
        winA={wins.a}
        winB={wins.b}
        diff={d}
        statement={describeDifference(d, 'dB', WORDS_MARGIN)}
        words={WORDS_MARGIN}
        markers={markers}
      />
    )
  }

  return (
    <div className="space-y-4">
      <Gate perm="network:diagnose" mode="disable">
        <Button icon={<Crosshair className="h-4 w-4" />} onClick={() => set({ view: 'aim' })} title="Full-screen live signal meter for moving the antenna by hand. This sends paced traces to the repeater.">
          Aim antenna
        </Button>
      </Gate>
      <MarkerBar contactKey={key} onPick={(m) => setOverride({ ...setup, mode: 'marker', markerId: m.id })} />
      <CompareBar markers={markers} setup={setup} onChange={setOverride} windows={wins} warning={warning} />
      <ErrorBox error={status.error} title="Could not load status history" />
      <ErrorBox error={links.error} title="Could not load link history" />
      {problem && <p role="alert" className="text-sm text-red-300">{problem}</p>}
      {!wins && !problem && <p className="text-sm text-zinc-300">Choose a marker, or two custom ranges, to compare.</p>}
      {wins && !problem && (status.isLoading || links.isLoading) && <p className="text-sm text-zinc-400">Loading history…</p>}
      {wins && !problem && noData && <p className="text-sm text-zinc-300">There is no stored history for this repeater in this range. Request status or run a link test to start one.</p>}
      {wins && !problem && !noData && !status.isLoading && !links.isLoading && (
        <>
          <Card title="Neighbours" subtitle="Margin over the decode limit, median in A and in B, per neighbour and direction. A difference counts only when it is larger than the scatter of the readings">
            <div className="space-y-3">
              <p className="text-xs text-zinc-300">
                {gained.length === 0 && lost.length === 0
                  ? 'The same neighbours were heard in A and in B.'
                  : `Heard in B and not in A: ${gained.length ? gained.map(label).join(', ') : 'none'}. Heard in A and not in B: ${lost.length ? lost.map(label).join(', ') : 'none'}.`}{' '}
                <span className="text-zinc-400">Hearing more neighbours is not better by itself: it can come with more interference as well as more reach.</span>
              </p>
              <ChangeTable changes={changes} selected={peer} onSelect={(p) => set({ sel: p })} self={self} />
            </div>
          </Card>
          <Card
            title="Overlay of A and B"
            subtitle="Both windows on one axis, hours since each began; the grey band is the difference between the two medians"
            actions={
              <Field label="Neighbour charted">
                {(id) => (
                  <Select id={id} value={peer ?? ''} onChange={(e) => set({ sel: e.target.value })} disabled={changes.length === 0} className="max-w-60">
                    {changes.map((c) => (
                      <option key={c.peer} value={c.peer}>
                        {label(c.peer)}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>
            }
          >
            <div className="grid gap-3 xl:grid-cols-2">
              {linkChart('rx_snr')}
              {linkChart('tx_snr')}
              {figure('noise', 'Noise floor', 'Background level at the repeater (dBm); a lower number hears weaker signals', 'dBm', 1)}
              {figure('err_pct', 'Receive error share', 'Share of packets picked up that could not be decoded', '%', 1)}
              {figure('tx_pct', 'Transmit airtime', 'Share of time transmitting; follows how busy the mesh was as well as the link', '%', 2)}
              {figure('rx_pct', 'Receive airtime', 'Share of time receiving; follows how busy the mesh was as well as the link', '%', 2)}
            </div>
          </Card>
        </>
      )}
      {!status.isLoading && !links.isLoading && !noData && <Heatmaps rows={rows} links={allLinks} peers={peers} peer={peer} onPeer={(p) => set({ sel: p })} range={heat} widened={heat.widened} markers={markers} self={self} />}
      <RunList contactKey={key} />
      <div>
        <h3 className="mb-2 text-sm font-medium text-zinc-200">Reported by the repeater</h3>
        <div className="grid gap-4 xl:grid-cols-2">
          <StatusCard contact={contact} />
          <TelemetryCard contact={contact} />
        </div>
      </div>
    </div>
  )
}
