// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { absoluteTime, relativeTime } from '../../../lib/format'
import { crosshairFraction, useCrosshair } from './page/crosshair'
import { historyBand, type BandPeriod } from './remoteModel'
import type { RouteHistory } from '../../../api/remoteTypes'

/**
 * Fill per chain letter: a colour and a pattern, so two chains differ without
 * colour (and each period carries its letter and, in the list, its relays).
 */
const INK = '#18181b'
const STYLES = [
  { color: '#10b981', css: (c: string) => ({ background: c }) },
  { color: '#0ea5e9', css: (c: string) => ({ background: `repeating-linear-gradient(45deg, ${c} 0 3px, ${INK} 3px 4.5px)` }) },
  { color: '#d97706', css: (c: string) => ({ backgroundColor: c, backgroundImage: `radial-gradient(${INK} 1.3px, transparent 1.4px)`, backgroundSize: '6px 6px' }) },
  { color: '#8b5cf6', css: (c: string) => ({ background: `repeating-linear-gradient(45deg, ${c} 0 3px, ${INK} 3px 4.5px), repeating-linear-gradient(-45deg, ${c} 0 3px, ${INK} 3px 4.5px)`, backgroundBlendMode: 'multiply' }) },
  { color: '#f43f5e', css: (c: string) => ({ background: `repeating-linear-gradient(0deg, ${c} 0 3px, ${INK} 3px 4.5px)` }) },
] as const

const styleOf = (letter: string) => STYLES[(letter.charCodeAt(0) - 65) % STYLES.length]
/** The fill for one chain letter (colour and pattern), for other bands that show the same routes. */
export const periodFill = (letter: string): React.CSSProperties => styleOf(letter).css(styleOf(letter).color)
const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })

function periodDescription(p: BandPeriod, now: number): string {
  const e = p.entry
  const until = e.until === null ? 'in use now' : `replaced ${relativeTime(e.until, now)}`
  const heard = e.heard_count > 0 && e.heard_hops !== null ? `; ${e.heard_count} packet${e.heard_count === 1 ? '' : 's'} heard, last with ${e.heard_hops} ${e.heard_hops === 1 ? 'hop' : 'hops'}` : ''
  return `since ${absoluteTime(e.first_seen)}, ${until}${heard}`
}

/** When each stored route to this repeater was in use: a band over the range, a flag at each change, and the same facts as a list. */
export function RouteHistoryBand({ history, from, to, now }: { history: RouteHistory; from: number; to: number; now: number }) {
  const cross = useCrosshair()
  const crossAt = crosshairFraction(cross, from, to)
  const band = historyBand(history, from, to)
  if (band.periods.length === 0)
    return (
      <p className="text-sm text-zinc-300" data-testid="history-empty">
        No stored route is on record for this range. HopLight records the route whenever the radio's stored route to a node changes, so history starts from the first change it sees.
      </p>
    )
  const summary = band.changes === 0 ? 'No route change in this range' : `${band.changes} route ${band.changes === 1 ? 'change' : 'changes'} in this range`
  const pct = (x: number) => `${(x * 100).toFixed(3)}%`
  return (
    <div className="space-y-2" data-testid="route-history">
      <p className="text-sm font-semibold text-zinc-100" role="status">
        {summary}
      </p>
      <div>
        <div
          role="img"
          className="relative mt-4 h-8 w-full overflow-visible rounded-sm border border-zinc-700"
          aria-label={`Route history from ${day(from)} to ${day(to)}. ${summary}. ${band.periods.map((p) => `Route ${p.letter}: ${p.label}`).join('. ')}.`}
        >
          {band.periods.map((p, i) => (
            <div key={i} data-period={p.letter} title={`Route ${p.letter}: ${p.label}; ${periodDescription(p, now)}`} className="absolute inset-y-0 flex items-center justify-center" style={{ left: pct(p.x0), width: pct(p.x1 - p.x0), ...styleOf(p.letter).css(styleOf(p.letter).color) }}>
              <span className="rounded border border-zinc-300 bg-zinc-950 px-1.5 text-xs font-bold text-zinc-50">{p.letter}</span>
            </div>
          ))}
          {crossAt !== null && <div aria-hidden="true" data-testid="crosshair" className="pointer-events-none absolute -inset-y-1 w-px bg-zinc-200" style={{ left: pct(crossAt) }} />}
          {band.marks.map((m, i) => (
            <div key={i} data-change={i} title={`Route changed ${absoluteTime(m.at)}: ${m.from} to ${m.to}`} className="absolute -inset-y-1 w-0.5 -translate-x-1/2 bg-zinc-50" style={{ left: pct(m.x) }}>
              <span aria-hidden="true" className="absolute -top-3.5 left-1/2 -translate-x-1/2 text-[10px] leading-none text-zinc-50">
                ▼
              </span>
            </div>
          ))}
        </div>
        <div className="mt-1 flex justify-between text-xs text-zinc-300" aria-hidden="true">
          <span>{day(from)}</span>
          <span>{day(to)}</span>
        </div>
      </div>
      <ol className="space-y-1.5 text-sm" aria-label="Routes in order">
        {band.periods.map((p, i) => {
          const s = styleOf(p.letter)
          return (
            <li key={i} className="flex items-start gap-2" data-period-row={p.letter}>
              <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border border-zinc-500 text-xs font-bold text-zinc-50" style={{ background: s.color + '33' }} aria-hidden="true">
                {p.letter}
              </span>
              <span className="min-w-0">
                <span className="font-medium text-zinc-100">
                  Route {p.letter}: {p.label}
                </span>
                {p.current && <span className="ml-2 whitespace-nowrap rounded bg-emerald-500/10 px-1.5 py-0.5 text-xs text-emerald-200 ring-1 ring-emerald-500/40 ring-inset">in use now</span>}
                <span className="block text-xs text-zinc-300">
                  {periodDescription(p, now)}
                  {p.beganBefore ? ' (began before this range)' : ''}
                </span>
              </span>
            </li>
          )
        })}
      </ol>
    </div>
  )
}
