// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useId, type ReactNode } from 'react'
import { relativeTime } from '../../../../lib/format'
import { MARGIN_SOLID_DB, MARGIN_THIN_DB, MARGIN_WORD, type MarginBand } from '../../../../lib/signal'
import { bandColor } from '../RouteStrip'
import { SelfName } from '../SelfName'
import { GAUGE_SCALE_DB, gaugeBar, type Side } from './model'

const W = 240
const H = 42
const MID = W / 2
const HALF = 108
const LABEL_Y = 8
const BAR_Y = 23
const BAR_H = 14
const DARK = '#18181b' // zinc-900

export const signed = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}`

/** Glyph beside each band word, so the band reads without colour. */
export const BAND_GLYPH: Record<MarginBand, string> = { solid: '✓', thin: '~', marginal: '!', below: '✕', none: '?' }

/** The accessible name of a gauge. */
export function gaugeLabel(name: string, self: string, rx: Side, tx: Side): string {
  const part = (lead: string, s: Side, first: boolean) => (s.margin === null ? `${lead}: no reading` : `${lead} at ${signed(s.margin)} dB${first ? ' over the decode limit' : ''}, ${MARGIN_WORD[s.band]}`)
  return `${part(`${self} hears ${name}`, rx, true)}; ${part(`${name} hears ${self}`, tx, false)}`
}

/** A name that fits a label in the drawing; the whole name goes in a title. */
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** Fill for each band. Solid is plain; the others carry a texture so the band shows without colour. */
function Patterns({ id }: { id: string }) {
  return (
    <defs>
      <pattern id={`${id}-thin`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="6" height="6" fill={bandColor('thin')} />
        <rect width="2" height="6" fill={DARK} opacity="0.45" />
      </pattern>
      <pattern id={`${id}-marginal`} width="5" height="5" patternUnits="userSpaceOnUse">
        <rect width="5" height="5" fill={bandColor('marginal')} />
        <circle cx="2.5" cy="2.5" r="1" fill={DARK} opacity="0.6" />
      </pattern>
      <pattern id={`${id}-below`} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="5" height="5" fill={bandColor('below')} />
        <path d="M0,0 H5 M0,0 V5" stroke={DARK} strokeWidth="1.4" opacity="0.7" />
      </pattern>
    </defs>
  )
}

function fillFor(id: string, band: MarginBand): string {
  if (band === 'solid') return bandColor('solid')
  if (band === 'none') return 'none'
  return `url(#${id}-${band})`
}

function Half({ id, dir, side }: { id: string; dir: 'rx' | 'tx'; side: Side }) {
  const left = dir === 'rx'
  const bar = gaugeBar(side.margin, HALF)
  const x0 = left ? MID - HALF : MID + 1
  const outerX = left ? MID - HALF : MID + HALF
  if (bar.kind === 'none') {
    return (
      <g data-side={dir} data-kind="none">
        <rect x={x0} y={BAR_Y} width={HALF - 1} height={BAR_H} rx="2" fill="none" stroke="#a1a1aa" strokeWidth="1" strokeDasharray="1.5 3" />
        <text x={x0 + (HALF - 1) / 2} y={BAR_Y + BAR_H - 3.5} textAnchor="middle" fontSize="9" fill="#a1a1aa">
          no reading
        </text>
      </g>
    )
  }
  const color = bandColor(side.band)
  if (bar.kind === 'positive') {
    const w = bar.len
    const x = left ? MID - w : MID + 1
    return (
      <g data-side={dir} data-kind="positive">
        <rect x={x} y={BAR_Y} width={w} height={BAR_H} fill={fillFor(id, side.band)} stroke={color} strokeWidth="1" />
        {bar.clipped && <path d={left ? `M${outerX + 5},${BAR_Y} l-5,${BAR_H / 2} l5,${BAR_H / 2}` : `M${outerX - 5},${BAR_Y} l5,${BAR_H / 2} l-5,${BAR_H / 2}`} fill="none" stroke={DARK} strokeWidth="1.5" />}
      </g>
    )
  }
  // Below the limit: a short hatched stub on the opposite side of the line, in this side's own half of the bar height.
  const w = bar.len
  const x = left ? MID + 1 : MID - w
  const y = left ? BAR_Y : BAR_Y + BAR_H / 2
  return (
    <g data-side={dir} data-kind="negative">
      <rect x={x} y={y} width={w} height={BAR_H / 2} fill={fillFor(id, 'below')} stroke={color} strokeWidth="1" />
    </g>
  )
}

/**
 * Two-sided margin gauge. The centre line is the decode limit of the spreading
 * factor in force (margin 0). Left: the repeater hears the neighbour. Right:
 * the neighbour hears the repeater. Both halves share one 20 dB scale. A
 * missing side is a dotted outline marked "no reading", never a zero bar.
 */
export function MarginGauge({ rx, tx, limitDb, sf, name, self, className }: { rx: Side; tx: Side; limitDb: number | null; sf: number | null; name: string; self: string; className?: string }) {
  const id = useId().replace(/:/g, '')
  const tick = (db: number, s: 1 | -1) => MID + s * (db / GAUGE_SCALE_DB) * HALF
  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={gaugeLabel(name, self, rx, tx)} className={className ?? 'block w-full'}>
      <Patterns id={id} />
      <text data-label="rx" x={MID - HALF} y={LABEL_Y} textAnchor="start" fontSize="7.5" fontWeight="600" fill="#7dd3fc">
        <title>{`${self} hears ${name}`}</title>
        {`${clip(self, 15)} hears`}
      </text>
      <text data-label="tx" x={MID + HALF} y={LABEL_Y} textAnchor="end" fontSize="7.5" fontWeight="600" fill="#d4d4d8">
        <title>{`${name} hears ${self}`}</title>
        {`${clip(name, 15)} hears`}
      </text>
      <text x={MID} y="18" textAnchor="middle" fontSize="8" fill="#a1a1aa">
        {limitDb === null ? 'limit unknown' : `limit ${limitDb.toFixed(1)} dB${sf ? `, SF${sf}` : ''}`}
      </text>
      {[MARGIN_THIN_DB, MARGIN_SOLID_DB].flatMap((db) =>
        ([-1, 1] as const).map((s) => <line key={`${db}${s}`} x1={tick(db, s)} x2={tick(db, s)} y1={BAR_Y - 2} y2={BAR_Y + BAR_H + 2} stroke="#52525b" strokeWidth="1" strokeDasharray="1 2" />),
      )}
      <Half id={id} dir="rx" side={rx} />
      <Half id={id} dir="tx" side={tx} />
      <line x1={MID} x2={MID} y1={BAR_Y - 3} y2={BAR_Y + BAR_H + 3} stroke="#e4e4e7" strokeWidth="1.5" />
    </svg>
  )
}

const SRC: Record<'neighbours' | 'trace', string> = { neighbours: 'neighbour table', trace: 'trace' }

function ReadoutSide({ who, s, now }: { who: ReactNode; s: Side; now: number }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] text-zinc-400">{who}</p>
      {s.margin === null && s.snr === null ? (
        <p className="text-sm font-medium text-zinc-300">no reading</p>
      ) : (
        <>
          <p className="flex flex-wrap items-baseline gap-x-1.5">
            <span className="font-mono text-sm font-semibold tabular-nums text-zinc-100">{s.margin === null ? `${signed(s.snr!)} dB SNR` : `${signed(s.margin)} dB`}</span>
            <span className="text-[11px] font-medium text-zinc-300">
              <span aria-hidden="true">{BAND_GLYPH[s.band]} </span>
              {s.margin === null ? 'no limit known' : MARGIN_WORD[s.band]}
            </span>
          </p>
          <p className="text-[11px] text-zinc-400">
            {s.source ? SRC[s.source] : ''}
            {s.ts !== null ? `, ${relativeTime(s.ts, now)}` : ''}
          </p>
        </>
      )}
    </div>
  )
}

/**
 * The numbers under a gauge: margin, band word, source and age for each side.
 * Each side is headed by who hears whom, with this repeater's name in its own
 * colour, so neither side is "it".
 */
export function GaugeReadout({ rx, tx, now, self, name }: { rx: Side; tx: Side; now: number; self: string; name: string }) {
  return (
    <div className="grid grid-cols-2 gap-x-3">
      <ReadoutSide
        who={
          <>
            <span aria-hidden="true">← </span>
            <SelfName>{self}</SelfName> hears {name}
          </>
        }
        s={rx}
        now={now}
      />
      <div className="text-right [&>div]:ml-auto">
        <ReadoutSide
          who={
            <>
              {name} hears <SelfName>{self}</SelfName>
              <span aria-hidden="true"> →</span>
            </>
          }
          s={tx}
          now={now}
        />
      </div>
    </div>
  )
}
