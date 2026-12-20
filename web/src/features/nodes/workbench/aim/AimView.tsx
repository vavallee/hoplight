// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { Play, Square, Volume2, VolumeX, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Contact, TraceResult } from '../../../../api/types'
import { Gate } from '../../../../auth/Gate'
import { Button } from '../../../../components/Button'
import { Select } from '../../../../components/Field'
import { useToast } from '../../../../components/Toast'
import { marginBand } from '../../../../lib/signal'
import { useMarkerActions, useMarkers } from '../markerHooks'
import { useWorkbenchState } from '../useWorkbenchState'
import { BigFigure, Strip } from './Meter'
import { LOOP_LIMITS } from './loopMachine'
import { MarkButton, MarkForm, PositionList } from './Positions'
import { positionFromMarker, rankPositions, readingFromTrace, snapshot, summarise, weakerOf, type Reading, type Target } from './model'
import { RADIO_SEL, chooseTarget, traceFor } from './target'
import { STOP_TEXT, limitsText, mmss, secsUntil, waitingText } from './text'
import { Tone } from './tone'
import { useAimLoop } from './useAimLoop'
import { useAimTargets } from './useAimTargets'
import { useWakeLock } from './useWakeLock'

/** Positions marked within this long ago count as this session's. */
const SESSION_MS = 12 * 3_600_000
const STRIP_N = 30

const lastWith = (rs: Reading[], dir: 'rx' | 'tx') => {
  for (let i = rs.length - 1; i >= 0; i--) if (rs[i]![dir] !== null) return rs[i]!
  return null
}
const peakOf = (rs: Reading[], dir: 'rx' | 'tx') => {
  const v = rs.map((r) => r[dir]).filter((x): x is number => x !== null)
  return v.length ? Math.max(...v) : null
}

/**
 * The antenna aiming view: a full-screen live meter for moving an antenna by
 * hand. A paced loop traces the chosen link; the big figures are the margin
 * over the decode limit each way. Reached from the Experiment view and kept in
 * the URL as ?view=aim (and &sel= the neighbour, or "radio").
 */
export function AimView({ contact }: { contact: Contact }) {
  const key = contact.public_key
  const { state: url, set } = useWorkbenchState()
  const toast = useToast()
  const { rows, reach, radioSf, radioName, loading } = useAimTargets(contact)
  const target = useMemo(() => chooseTarget({ sel: url.sel, rows, direct: reach?.route === 'direct', repeaterKey: key, radioName }), [url.sel, rows, reach?.route, key, radioName])
  const plan = useMemo(() => (target ? traceFor(target, reach) : null), [target, reach])

  const [readings, setReadings] = useState<Reading[]>([])
  const [holdFrom, setHoldFrom] = useState(0)
  const [windowFrom, setWindowFrom] = useState(0)
  const [marking, setMarking] = useState(false)
  const [toneOn, setToneOn] = useState(false)
  const [tick, setTick] = useState(() => Date.now())
  const tone = useRef<Tone | null>(null)
  if (tone.current === null) tone.current = new Tone()

  const latest = useRef({ target, plan, radioSf })
  useEffect(() => {
    latest.current = { target, plan, radioSf }
  })
  const onTrace = useCallback((res: TraceResult | null) => {
    const { target: t, plan: p, radioSf: sf } = latest.current
    if (!t || !res || !p || !p.ok) return
    const r = readingFromTrace(res, t, p.relays, sf, Date.now())
    setReadings((rs) => [...rs, r])
    tone.current?.beep(r.answered ? weakerOf(r) : null)
  }, [])
  const loop = useAimLoop(key, () => (latest.current.plan?.ok ? latest.current.plan.req : null), onTrace)
  const running = loop.state.phase === 'running'
  const wake = useWakeLock(running)

  useEffect(() => {
    const t = setInterval(() => setTick(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  useEffect(() => {
    const t = tone.current
    return () => t?.disable()
  }, [])

  const markers = useMarkers(key)
  const { create } = useMarkerActions(key)
  const positions = useMemo(
    () =>
      (markers.data ?? [])
        .map(positionFromMarker)
        .filter((p): p is NonNullable<typeof p> => p !== null && target !== null && p.targetKey === target.key && tick - p.at < SESSION_MS),
    // `tick` moves every second; the list only changes with the markers or the target.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [markers.data, target],
  )
  const ranking = useMemo(() => rankPositions(positions), [positions])

  const windowSummary = useMemo(() => summarise(readings.slice(windowFrom)), [readings, windowFrom])
  const rxLast = lastWith(readings, 'rx')
  const txLast = lastWith(readings, 'tx')
  const newest = readings[readings.length - 1]
  const lastAnswered = [...readings].reverse().find((r) => r.answered)
  const answered = readings.filter((r) => r.answered).length
  const ageSecs = lastAnswered ? Math.max(0, Math.round((tick - lastAnswered.ts) / 1000)) : null
  const limitMs = LOOP_LIMITS.maxDurationMs

  const toggle = useCallback(() => {
    if (running) loop.stop('operator')
    else if (plan?.ok) loop.start()
  }, [running, loop, plan])
  const openMark = useCallback(() => {
    if (target) setMarking(true)
  }, [target])

  // Space starts and stops, m marks. Neither fires while typing in a field.
  useEffect(() => {
    const typing = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
    }
    const down = (e: KeyboardEvent) => {
      if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key === ' ' || e.code === 'Space') {
        e.preventDefault()
        if (!e.repeat) toggle()
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault()
        if (!e.repeat) openMark()
      }
    }
    // A focused button would also click on the space key's release; the loop has already toggled.
    const up = (e: KeyboardEvent) => {
      if (!typing(e) && (e.key === ' ' || e.code === 'Space')) e.preventDefault()
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => {
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
    }
  }, [toggle, openMark])

  const changeTarget = (sel: string) => {
    loop.stop('operator')
    setReadings([])
    setHoldFrom(0)
    setWindowFrom(0)
    setMarking(false)
    set({ sel })
  }

  const save = async (label: string) => {
    if (!target) return
    try {
      await create.mutateAsync({ kind: 'antenna', label, readings: snapshot(target, latest.current.radioSf, windowSummary) })
      toast.success('Position marked', label)
      setMarking(false)
      // The next position starts from a clean window and a clean hold.
      setWindowFrom(readings.length)
      setHoldFrom(readings.length)
    } catch {
      // The mutation's own handler already showed the error; keep the form open.
    }
  }

  const st = loop.state
  const nextIn = running && !st.inflight ? secsUntil(st.notBefore, tick) : null
  const toggleTone = () => {
    const t = tone.current!
    if (t.on) t.disable()
    else t.enable()
    setToneOn(t.on)
  }

  return (
    <div role="dialog" aria-modal="true" aria-label="Antenna aiming" className="fixed inset-0 z-50 flex flex-col overflow-y-auto bg-zinc-950 text-zinc-100">
      <div className="mx-auto w-full max-w-lg flex-1 space-y-4 px-3 pb-6 pt-3">
        <header className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-2xl font-bold leading-tight">Aim antenna</h1>
            <p className="truncate text-base text-zinc-300">{contact.name || key.slice(0, 8)}</p>
          </div>
          <Button size="md" icon={<X className="h-5 w-5" />} onClick={() => set({ view: 'experiment' })} className="h-11 px-4 text-base">
            Close
          </Button>
        </header>

        <div>
          <label htmlFor="aim-target" className="mb-1 block text-base font-semibold text-zinc-100">
            Link being measured
          </label>
          <Select id="aim-target" value={target ? (target.kind === 'radio' ? RADIO_SEL : target.key) : ''} onChange={(e) => changeTarget(e.target.value)} disabled={running || (rows.length === 0 && reach?.route !== 'direct')} className="h-12 text-lg">
            {!target && <option value="">{loading ? 'Loading neighbours…' : 'No neighbour to measure'}</option>}
            {rows.map((r) => (
              <option key={r.key} value={r.key}>
                {r.name}
                {r.weakest !== null ? ` (weakest ${r.weakest > 0 ? '+' : ''}${r.weakest.toFixed(1)} dB)` : ' (no reading yet)'}
              </option>
            ))}
            {reach?.route === 'direct' && <option value={RADIO_SEL}>{`${radioName} (my radio) and this repeater`}</option>}
          </Select>
          {plan && !plan.ok && <p className="mt-2 text-base font-medium text-amber-300">{plan.problem}</p>}
        </div>

        {newest && !newest.answered && (
          <p role="status" className="rounded-lg bg-red-500/10 p-3 text-lg font-semibold text-red-200 ring-1 ring-red-500/40">
            ✕ The last trace got no reply.{lastAnswered ? ' The figures below are from the last one that did.' : ' Nothing has been heard on this link yet.'}
          </p>
        )}

        <TargetFigures target={target} rx={rxLast?.rx ?? null} tx={txLast?.tx ?? null} peakRx={peakOf(readings.slice(holdFrom), 'rx')} peakTx={peakOf(readings.slice(holdFrom), 'tx')} />

        <div className="flex flex-wrap items-center justify-between gap-2 text-lg" data-block="reading-meta">
          <p className="font-semibold" data-figure="age">
            {ageSecs === null ? 'No reading yet' : `Reading ${ageSecs} s ago`}
          </p>
          <p className="font-bold" data-figure="replies">
            Replies {answered} / {readings.length}
            <span className="ml-1 text-base font-normal text-zinc-300">this session</span>
          </p>
          <Button onClick={() => setHoldFrom(readings.length)} className="h-11 px-4 text-base" disabled={readings.length === holdFrom}>
            Reset peak hold
          </Button>
        </div>
        <Strip readings={readings} n={STRIP_N} />

        <section aria-label="Repeat trace" className="space-y-3 rounded-xl bg-zinc-900 p-4 ring-1 ring-zinc-700">
          <div aria-live="polite" className="text-lg" data-block="loop-status">
            {running ? (
              <>
                <p className="font-semibold" data-figure="progress">
                  Trace {st.sent} of {LOOP_LIMITS.maxTraces} · {mmss(Math.min(limitMs, tick - (st.startedAt ?? tick)))} of {mmss(limitMs)}
                </p>
                <p data-figure="countdown">
                  {nextIn === null ? 'Waiting for ' : `Next trace in ${nextIn} s, waiting for `}
                  {waitingText(nextIn === null ? 'reply' : st.waiting, st)}.
                </p>
              </>
            ) : st.phase === 'stopped' && st.stopReason ? (
              <p className="font-semibold text-amber-200">{STOP_TEXT[st.stopReason]}</p>
            ) : (
              <p className="text-zinc-200">Not running. Nothing is transmitted until you start.</p>
            )}
          </div>
          <p className="text-sm text-zinc-300" data-block="limits">
            {limitsText()}
          </p>
        </section>

        <section aria-label="Mark position" className="space-y-3">
          {marking && <MarkForm summary={windowSummary} saving={create.isPending} onSave={save} onCancel={() => setMarking(false)} />}
          <p className="text-base text-zinc-200" data-figure="window">
            At this position: {windowSummary.n} reading{windowSummary.n === 1 ? '' : 's'} with both directions
            {windowSummary.medWeaker !== null && <>, weaker-direction median {windowSummary.medWeaker.toFixed(1)} dB ({marginBand(windowSummary.medWeaker)})</>}.
          </p>
        </section>

        <section aria-label="Marked positions" className="space-y-2">
          <h2 className="text-xl font-bold">Marked positions</h2>
          <p className="text-base text-zinc-300">This link, last 12 hours, ranked by the median margin of the weaker direction.</p>
          <PositionList ranking={ranking} />
        </section>

        <section aria-label="Options" className="space-y-2 rounded-xl bg-zinc-900 p-4 ring-1 ring-zinc-700">
          <Button
            onClick={toggleTone}
            aria-pressed={toneOn}
            disabled={!tone.current.supported()}
            icon={toneOn ? <Volume2 className="h-6 w-6" /> : <VolumeX className="h-6 w-6" />}
            className="h-12 w-full text-lg"
          >
            Tone: {toneOn ? 'ON' : 'OFF'}
          </Button>
          <p className="text-base text-zinc-300">{tone.current.supported() ? 'Off until you turn it on. One short beep per reading; a higher pitch is a stronger weaker-direction margin, a low buzz is no reply.' : 'This browser has no Web Audio.'}</p>
          <p className="text-base text-zinc-300" data-block="wake">
            {wake === 'held' ? 'The screen is kept awake while the loop runs.' : wake === 'unsupported' ? 'This browser cannot keep the screen awake; it may sleep while you aim.' : wake === 'refused' ? 'The browser refused to keep the screen awake; it may sleep.' : 'The screen is kept awake only while traces run.'}
          </p>
        </section>
      </div>
      <div className="sticky bottom-0 border-t border-zinc-700 bg-zinc-950/95 px-3 py-3 backdrop-blur" data-block="controls">
        <div className="mx-auto grid max-w-lg grid-cols-2 gap-3">
          <Gate perm="network:diagnose" mode="disable">
            <Button
              variant={running ? 'danger' : 'primary'}
              icon={running ? <Square className="h-6 w-6" /> : <Play className="h-6 w-6" />}
              onClick={toggle}
              disabled={!running && !plan?.ok}
              className={`h-16 w-full text-xl ${running ? 'bg-red-700! text-white! ring-red-400! hover:bg-red-600!' : ''}`}
              aria-keyshortcuts="Space"
            >
              {running ? 'Stop traces' : 'Start traces'}
              <kbd className="ml-1 hidden rounded bg-black/30 px-2 py-0.5 font-mono text-sm sm:inline">space</kbd>
            </Button>
          </Gate>
          <MarkButton onClick={openMark} disabled={!target} />
        </div>
      </div>
    </div>
  )
}

function TargetFigures({ target, rx, tx, peakRx, peakTx }: { target: Target | null; rx: number | null; tx: number | null; peakRx: number | null; peakTx: number | null }) {
  const other = target ? (target.kind === 'radio' ? 'my radio' : target.name) : 'it'
  return (
    <div className="space-y-3" data-block="figures">
      <BigFigure label={`Repeater hears ${other}`} margin={rx} peak={peakRx} />
      <BigFigure label={`${target?.kind === 'radio' ? 'My radio' : target ? target.name : 'It'} hears repeater`} margin={tx} peak={peakTx} />
    </div>
  )
}
