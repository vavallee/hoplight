// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { LEVEL_COLOR, LEVEL_TEXT, MARGIN_SOLID_DB, MARGIN_THIN_DB, MARGIN_WORD, bandLevel, marginBand, marginLevel, type MarginBand } from '../../../../lib/signal'
import type { Reading } from './model'

/** A margin as the big figure prints it: signed, one decimal, "—" when there is none. */
export function fmtMargin(m: number | null | undefined): string {
  if (m === null || m === undefined || Number.isNaN(m)) return '—'
  const r = Math.round(m * 10) / 10
  return `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r).toFixed(1)}`
}

/** The band as a shape, so it reads without colour: filled circle solid, triangle thin, diamond marginal, square with a cross below the limit, dash for none. */
export function BandShape({ band, className = 'h-9 w-9' }: { band: MarginBand; className?: string }) {
  const level = bandLevel(band)
  return (
    <svg viewBox="0 0 32 32" className={`${className} shrink-0 ${LEVEL_TEXT[level]}`} aria-hidden="true" data-shape={band}>
      {band === 'solid' && <circle cx="16" cy="16" r="13" fill="currentColor" />}
      {band === 'thin' && <path d="M16 3 30 28H2Z" fill="currentColor" />}
      {band === 'marginal' && <path d="M16 2 30 16 16 30 2 16Z" fill="currentColor" />}
      {band === 'below' && (
        <>
          <rect x="3" y="3" width="26" height="26" rx="2" fill="none" stroke="currentColor" strokeWidth="3.5" />
          <path d="M10 10 22 22M22 10 10 22" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
        </>
      )}
      {band === 'none' && <path d="M5 16h22" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />}
    </svg>
  )
}

/** One direction: the margin over the decode limit in very large numerals, its band word and shape, and the held peak. */
export function BigFigure({ label, margin, peak }: { label: string; margin: number | null; peak: number | null }) {
  const band = marginBand(margin)
  const level = marginLevel(margin)
  return (
    <section aria-label={label} className="rounded-xl bg-zinc-900 p-4 ring-1 ring-zinc-700" data-band={band}>
      <h2 className="text-lg font-semibold leading-tight text-zinc-100">{label}</h2>
      <div className="mt-1 flex items-baseline gap-2">
        <span data-figure="margin" className={`text-7xl font-bold leading-none tabular-nums sm:text-8xl ${LEVEL_TEXT[level]}`} aria-label={margin === null ? 'no reading' : `${fmtMargin(margin)} dB over the decode limit`}>
          {fmtMargin(margin)}
        </span>
        <span className="text-2xl font-semibold text-zinc-300">dB</span>
      </div>
      <div className="mt-2 flex items-center gap-3">
        <BandShape band={band} />
        <span data-figure="band" className={`text-3xl font-bold uppercase tracking-wide ${LEVEL_TEXT[level]}`}>
          {MARGIN_WORD[band]}
        </span>
      </div>
      <p className="mt-3 text-2xl font-semibold text-zinc-100">
        <span className="text-base font-semibold tracking-wider text-zinc-300">PEAK HOLD </span>
        <span data-figure="peak" className="tabular-nums">
          {fmtMargin(peak)}
        </span>
        <span className="text-base text-zinc-300"> dB</span>
      </p>
    </section>
  )
}

const DOMAIN_LO = -5
const DOMAIN_HI = 25
const H = 64

/** The last readings as paired bars, the repeater's side on the left of each pair; an unanswered trace is a cross on the baseline. */
export function Strip({ readings, n = 30 }: { readings: Reading[]; n?: number }) {
  const shown = readings.slice(-n)
  const W = 300
  const colW = W / n
  const y = (m: number) => H - ((Math.min(DOMAIN_HI, Math.max(DOMAIN_LO, m)) - DOMAIN_LO) / (DOMAIN_HI - DOMAIN_LO)) * H
  const x0 = n - shown.length // right-align: the newest reading is at the right edge
  const desc = shown.length === 0 ? 'No readings yet.' : `Last ${shown.length} readings, newest on the right.`
  return (
    <figure className="rounded-xl bg-zinc-900 p-3 ring-1 ring-zinc-700">
      <figcaption className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3 text-base font-semibold text-zinc-100">
        <span>Last {n} readings</span>
        <span className="text-sm font-normal text-zinc-300">left bar: repeater hears it, right bar: it hears repeater</span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H + 4}`} className="h-24 w-full" role="img" aria-label={desc} data-count={shown.length}>
        {[MARGIN_THIN_DB, MARGIN_SOLID_DB].map((t) => (
          <g key={t}>
            <line x1="0" x2={W} y1={y(t)} y2={y(t)} stroke="#a1a1aa" strokeWidth="0.6" strokeDasharray="3 3" />
            <text x="2" y={y(t) - 1.5} fontSize="7" fill="#d4d4d8">{`${t} dB`}</text>
          </g>
        ))}
        {shown.map((r, i) => {
          const cx = (x0 + i) * colW
          if (!r.answered) {
            return <path key={r.ts + ':' + i} data-reading="unanswered" d={`M${cx + 1} ${H - 7}l${colW - 2} 6m0 -6l${-(colW - 2)} 6`} stroke={LEVEL_COLOR.poor} strokeWidth="1.4" fill="none" />
          }
          const bar = (m: number | null, dx: number) => (m === null ? null : <rect x={cx + dx} y={y(m)} width={colW / 2 - 0.8} height={Math.max(1.5, H - y(m))} fill={LEVEL_COLOR[marginLevel(m)]} />)
          return (
            <g key={r.ts + ':' + i} data-reading="answered">
              {bar(r.rx, 0.4)}
              {bar(r.tx, colW / 2 + 0.4)}
            </g>
          )
        })}
      </svg>
      <p className="text-sm text-zinc-300">Cross: no reply. Dashed lines: the {MARGIN_THIN_DB} dB and {MARGIN_SOLID_DB} dB band edges.</p>
    </figure>
  )
}
