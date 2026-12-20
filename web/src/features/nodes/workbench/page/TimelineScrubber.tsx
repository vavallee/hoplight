// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { ChevronLeft, ChevronRight, History, SkipBack, SkipForward } from 'lucide-react'
import { useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react'
import { absoluteTime } from '../../../../lib/format'
import type { Contact } from '../../../../api/types'
import { chainLabel, historyBand, type HistoryBand } from '../remoteModel'
import { periodFill } from '../RouteHistoryBand'
import { setCrosshair } from './crosshair'
import { asOfLabel, clampCursor, nextTick, stepCursor, type Tick } from './stateAt'
import { useTimeline } from './useTimeline'

const FINE = 0.01
const COARSE = 0.1
/** While dragging, the page is told at most this often. */
const DRAG_MS = 90

const btn =
  'inline-flex min-h-11 min-w-11 items-center justify-center gap-1 rounded-md border border-zinc-700 bg-zinc-900 px-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500 disabled:cursor-not-allowed disabled:opacity-50 sm:min-h-8 sm:min-w-8'

export interface ScrubberViewProps {
  from: number
  to: number
  /** The playhead time, or null when live. */
  asOf: number | null
  ticks: Tick[]
  band: HistoryBand | null
  /** The route at the playhead, in words. */
  routeText: string | null
  onChange: (t: number | null) => void
}

/**
 * A band over the page's time range with the route in use along it, a tick
 * for every marker, reboot and route change, and a playhead. Dragging the
 * playhead (or the arrow keys, or the buttons) replays the page as it stood
 * then; "back to now" (End, Escape) returns to live. The playhead is a slider
 * (role, value and text), every event a button, and the same moves have
 * buttons for touch.
 */
export function TimelineScrubberView({ from, to, asOf, ticks, band, routeText, onChange }: ScrubberViewProps) {
  const surface = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<number | null | undefined>(undefined)
  const lastSent = useRef(0)
  const range = { from, to }
  const shown = drag !== undefined ? drag : asOf
  const at = shown ?? to
  const x = (t: number) => `${(((t - from) / Math.max(1, to - from)) * 100).toFixed(3)}%`
  const timeAt = (e: PointerEvent) => {
    const r = surface.current?.getBoundingClientRect()
    if (!r || r.width === 0) return null
    return from + Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * (to - from)
  }
  const move = (e: PointerEvent, final: boolean) => {
    const t = timeAt(e)
    if (t === null) return
    const c = clampCursor(t, range)
    setDrag(c)
    const now = Date.now()
    if (final || now - lastSent.current >= DRAG_MS) {
      lastSent.current = now
      onChange(c)
    }
  }
  const onKey = (e: KeyboardEvent) => {
    const share = e.shiftKey || e.key === 'PageUp' || e.key === 'PageDown' ? COARSE : FINE
    let handled = true
    if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      const k = nextTick(ticks, at, e.key === 'ArrowRight' ? 1 : -1)
      if (k) onChange(k.at)
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown' || e.key === 'PageDown') onChange(stepCursor(shown, range, -1, share))
    else if (e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'PageUp') onChange(stepCursor(shown, range, 1, share))
    else if (e.key === 'Home') onChange(from)
    else if (e.key === 'End') onChange(null)
    else if (e.key === 'Escape' && asOf !== null) onChange(null)
    else handled = false
    if (handled) e.preventDefault()
  }
  const jump = (dir: 1 | -1) => {
    const k = nextTick(ticks, at, dir)
    if (k) onChange(k.at)
  }
  const valueText = shown === null ? 'Live, now' : `${asOfLabel(shown)}, not live`

  return (
    <section aria-label="Timeline" className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-zinc-300 uppercase">
          <History className="h-3.5 w-3.5" aria-hidden="true" /> Timeline
        </h3>
        <p className="text-xs text-zinc-400">
          {new Date(from).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} to {new Date(to).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}. Drag the playhead, or use the arrow keys, to replay an earlier time. Nothing is sent.
        </p>
      </div>

      {/* Events: one button per marker, reboot and route change. */}
      <div className="relative mt-2 h-11 sm:h-7" role="group" aria-label="Events on the timeline">
        {ticks.map((k, i) => (
          <button
            key={`${k.kind}-${k.at}-${i}`}
            type="button"
            title={`${absoluteTime(k.at)}: ${k.label}`}
            aria-label={`${k.label}, ${absoluteTime(k.at)}. Move the playhead here.`}
            data-tick={k.kind}
            onClick={() => onChange(k.at)}
            className="absolute top-0 flex h-11 min-h-11 min-w-11 -translate-x-1/2 sm:h-7 sm:min-h-7 sm:min-w-7 items-end justify-center rounded px-0.5 font-mono text-[10px] leading-none font-semibold text-zinc-100 hover:bg-zinc-800 focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-emerald-500"
            style={{ left: x(k.at) }}
          >
            <span className="flex flex-col items-center gap-0.5">
              <span className={k.kind === 'reboot' ? 'text-zinc-300' : ''}>{k.mark}</span>
              <span aria-hidden="true" className={`h-1.5 w-0.5 bg-zinc-100 ${k.kind === 'reboot' ? 'opacity-60' : ''}`} style={k.kind === 'marker' ? { width: 2 } : undefined} />
            </span>
          </button>
        ))}
      </div>

      {/* The band and the playhead. */}
      <div
        ref={surface}
        role="slider"
        tabIndex={0}
        aria-label="Timeline playhead"
        aria-orientation="horizontal"
        aria-valuemin={from}
        aria-valuemax={to}
        aria-valuenow={at}
        aria-valuetext={valueText}
        aria-describedby="timeline-help"
        onKeyDown={onKey}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture?.(e.pointerId)
          move(e, false)
        }}
        onPointerMove={(e) => {
          if (drag !== undefined || e.buttons === 1) move(e, false)
          const t = timeAt(e)
          setCrosshair(t)
        }}
        onPointerUp={(e) => {
          move(e, true)
          setDrag(undefined)
        }}
        onPointerCancel={() => setDrag(undefined)}
        onPointerLeave={() => setCrosshair(null)}
        className="relative h-10 w-full cursor-ew-resize touch-none overflow-visible rounded-sm border border-zinc-600 bg-zinc-950 select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-500 sm:h-8"
      >
        {band?.periods.map((p, i) => (
          <div key={i} aria-hidden="true" className="pointer-events-none absolute inset-y-0 flex items-center justify-start overflow-hidden border-l border-zinc-950/80 pl-1" style={{ left: `${(p.x0 * 100).toFixed(3)}%`, width: `${((p.x1 - p.x0) * 100).toFixed(3)}%`, ...(periodFill(p.letter) as CSSProperties) }}>
            <span className="rounded border border-zinc-300 bg-zinc-950 px-1 text-[10px] font-bold text-zinc-50">{p.letter}</span>
          </div>
        ))}
        {ticks.map((k, i) => (
          <div key={i} aria-hidden="true" className="pointer-events-none absolute inset-y-0 w-px bg-zinc-50/70" style={{ left: x(k.at) }} />
        ))}
        {/* Playhead: a line, a handle shaped as a flag, and the word "now" or the time, so position is never colour alone. */}
        <div aria-hidden="true" className="pointer-events-none absolute -inset-y-1.5 z-10 w-0.5 -translate-x-1/2 bg-amber-300" style={{ left: x(at) }} data-playhead={shown === null ? 'live' : 'replay'}>
          <span className="absolute -top-0.5 left-1/2 h-3 w-3 -translate-x-1/2 rotate-45 rounded-sm border border-zinc-950 bg-amber-300" />
          <span className="absolute -bottom-0.5 left-1/2 h-3 w-3 -translate-x-1/2 rotate-45 rounded-sm border border-zinc-950 bg-amber-300" />
        </div>
      </div>
      <p id="timeline-help" className="sr-only">
        Arrow keys move the playhead by one percent of the range, Shift or Page Up and Page Down by ten percent. Alt with an arrow jumps to the next event. Home goes to the start, End or Escape back to now.
      </p>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <button type="button" className={btn} onClick={() => jump(-1)} disabled={!nextTick(ticks, at, -1)} aria-label="Previous event">
          <SkipBack className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">Previous event</span>
        </button>
        <button type="button" className={btn} onClick={() => onChange(stepCursor(shown, range, -1, FINE))} aria-label="Step back one percent of the range">
          <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        </button>
        <button type="button" className={btn} onClick={() => onChange(stepCursor(shown, range, 1, FINE))} disabled={shown === null} aria-label="Step forward one percent of the range">
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
        </button>
        <button type="button" className={btn} onClick={() => jump(1)} disabled={!nextTick(ticks, at, 1)} aria-label="Next event">
          <span className="hidden sm:inline">Next event</span>
          <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
        {asOf !== null && (
          <button type="button" className={`${btn} border-amber-400/60 text-amber-200`} onClick={() => onChange(null)}>
            Back to now
          </button>
        )}
        <p className="ml-auto text-xs text-zinc-300" role="status" aria-live="polite">
          {asOf === null ? (
            <span>Live</span>
          ) : (
            <span>
              <strong className="font-semibold text-amber-200">{asOfLabel(asOf)}</strong>, not live.{routeText ? ` Route then: ${routeText}.` : ''}
            </span>
          )}
        </p>
      </div>
      <p className="mt-1 text-[11px] text-zinc-400">
        Ticks: <span className="font-mono text-zinc-200">A4</span> marker, <span className="font-mono text-zinc-200">↔</span> route change, <span className="font-mono text-zinc-200">R</span> reboot. Letters on the band are the routes in use.
      </p>
    </section>
  )
}

/** The timeline of one repeater, wired to the URL (playhead), the route history, markers and reboots. */
export function TimelineScrubber({ contact }: { contact: Contact }) {
  const t = useTimeline(contact.public_key)
  const band = t.history ? historyBand(t.history, t.range.from, t.range.to) : null
  return (
    <TimelineScrubberView
      from={t.range.from}
      to={t.range.to}
      asOf={t.asOf}
      ticks={t.ticks}
      band={band}
      routeText={t.routeThen ? `${t.routeThen.route === 'direct' ? 'direct' : chainLabel(t.routeThen)}` : null}
      onChange={t.setAsOf}
    />
  )
}
