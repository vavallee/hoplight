// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { Link } from 'react-router'
import { relativeTime } from '../../../lib/format'
import { bandLevel, LEVEL_COLOR, MARGIN_WORD, type MarginBand } from '../../../lib/signal'
import type { RouteModel, RouteNode, RouteSegment, SegmentDir } from './routeModel'

/** A request to this repeater that is on its way, or just failed to come back. */
export interface InFlight {
  active: boolean
  /** Unix ms the request was sent. */
  startedAt: number | null
  /** The last request did not return. */
  failed: boolean
  /** What was requested, e.g. "status request". */
  what?: string
}

const BAND_MARK: Record<MarginBand, string> = { solid: '✓', thin: '~', marginal: '!', below: '✕', none: '?' }
// Line texture by band, so the band shows without colour: solid and thin are unbroken, marginal dash-dot, below limit short dashes, unknown dotted.
const DASH: Record<MarginBand, string | undefined> = { solid: undefined, thin: undefined, marginal: '10 4 2 4', below: '4 4', none: '1 7' }
const GREY = '#a1a1aa' // zinc-400, 7.6:1 on zinc-900

export const bandColor = (band: MarginBand) => (band === 'none' ? GREY : LEVEL_COLOR[bandLevel(band)])

const signed = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}`

/** "→ +3.4 dB  margin +13.4", or "→ unknown" when there is no reading. Never a number it does not have. */
export function dirText(arrow: '→' | '←', d: SegmentDir | null): string {
  if (!d) return `${arrow} unknown`
  return `${arrow} ${signed(d.snr)} dB  ${d.margin === null ? 'no decode limit' : `margin ${signed(d.margin)}`}`
}

/** The caption under a segment: where the reading came from and how old it is, then the band word. */
export function segmentCaption(s: RouteSegment, now: number): string {
  if (s.unknown) return 'unknown: no reading for this hop'
  const src = s.source === 'neighbours' ? 'neighbour table' : 'trace'
  const age = s.ts ? relativeTime(s.ts, now) : ''
  const partial = !s.fwd || !s.ret ? ' · one way' : ''
  return `${src}, ${age} · ${BAND_MARK[s.band]} ${MARGIN_WORD[s.band]}${partial}`
}

const trunc = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t)

interface Geo {
  vertical: boolean
  width: number
  height: number
  node: (i: number) => { x: number; y: number; w: number; h: number }
  /** Line from node i to i+1. */
  seg: (i: number) => { x1: number; y1: number; x2: number; y2: number; tx: number; ty: number; anchor: 'middle' | 'start' }
  nameMax: number
}

function geometry(count: number, vertical: boolean): Geo {
  if (vertical) {
    const W = 340
    const NH = 42
    const GAP = 62
    const node = (i: number) => ({ x: 8, y: 6 + i * (NH + GAP), w: W - 16, h: NH })
    return {
      vertical,
      width: W,
      height: 12 + count * NH + (count - 1) * GAP,
      node,
      seg: (i) => {
        const a = node(i)
        const y1 = a.y + NH
        return { x1: 28, y1, x2: 28, y2: y1 + GAP, tx: 42, ty: y1 + 17, anchor: 'start' }
      },
      nameMax: 40,
    }
  }
  const NW = 156
  const NH = 52
  const GAP = 204
  const node = (i: number) => ({ x: 6 + i * (NW + GAP), y: 38, w: NW, h: NH })
  return {
    vertical,
    width: 12 + count * NW + (count - 1) * GAP,
    height: 128,
    node,
    seg: (i) => {
      const a = node(i)
      return { x1: a.x + NW, y1: a.y + NH / 2, x2: a.x + NW + GAP, y2: a.y + NH / 2, tx: a.x + NW + GAP / 2, ty: a.y - 8, anchor: 'middle' }
    },
    nameMax: 17,
  }
}

function NodeBox({ n, g, i, failed }: { n: RouteNode; g: Geo; i: number; failed: boolean }) {
  const b = g.node(i)
  const stroke = n.role === 'target' ? '#34d399' : n.role === 'self' ? '#a1a1aa' : '#71717a'
  const body = (
    <g>
      <title>{`${n.label}${n.uncertain ? ' (not certain which node this hash is)' : ''}: ${n.sub}`}</title>
      <rect x={b.x} y={b.y} width={b.w} height={b.h} rx={8} fill="#18181b" stroke={stroke} strokeWidth={n.role === 'target' ? 2 : 1.5} strokeDasharray={n.uncertain ? '5 3' : undefined} />
      <text x={b.x + 10} y={b.y + (g.vertical ? 18 : 21)} fontSize={13} fontWeight={600} fill="#f4f4f5">
        {trunc(n.label, g.nameMax)}
        {n.uncertain ? ' ?' : ''}
      </text>
      <text x={b.x + 10} y={b.y + (g.vertical ? 34 : 39)} fontSize={11} fill="#a1a1aa">
        {trunc(n.sub, g.vertical ? 46 : 25)}
      </text>
      {failed && n.role === 'target' && (
        <text x={b.x + b.w - 8} y={b.y - 6} fontSize={12} fontWeight={700} textAnchor="end" fill="#fbbf24">
          ✕ did not return
        </text>
      )}
    </g>
  )
  if (n.role === 'relay' && n.key)
    return (
      <Link to={`/nodes/${n.key}`} aria-label={`Open ${n.label}`} className="outline-none [&:focus-visible_rect]:stroke-emerald-400 [&:focus-visible_rect]:stroke-[3px]">
        {body}
      </Link>
    )
  return body
}

function SegmentMark({ s, g, i, now }: { s: RouteSegment; g: Geo; i: number; now: number }) {
  const p = g.seg(i)
  const color = bandColor(s.band)
  const text = (dy: number, str: string, fill: string, weight = 400) => (
    <text x={p.tx} y={p.ty + dy} fontSize={12} fill={fill} textAnchor={p.anchor} fontWeight={weight}>
      {str}
    </text>
  )
  const known = (d: SegmentDir | null) => (d ? '#e4e4e7' : GREY)
  // Horizontal: forward above the line, return and caption below. Vertical: three lines beside the line.
  const dys = g.vertical ? [0, 15, 30] : [0, 52, 70]
  return (
    <g data-segment={i} data-band={s.band}>
      <line x1={p.x1} y1={p.y1} x2={p.x2} y2={p.y2} stroke={color} strokeWidth={s.unknown ? 2.5 : 4} strokeDasharray={DASH[s.band]} strokeLinecap="round" />
      {text(dys[0], dirText('→', s.fwd), known(s.fwd))}
      {text(dys[1], dirText('←', s.ret), known(s.ret))}
      {text(dys[2], segmentCaption(s, now), s.unknown ? GREY : color, 600)}
    </g>
  )
}

/** The route from my radio through every relay to the repeater, drawn as nodes joined by segments. */
export function RouteStrip({ model, inFlight, vertical, reduceMotion, now = Date.now() }: { model: RouteModel; inFlight?: InFlight; vertical: boolean; reduceMotion: boolean; now?: number }) {
  const g = geometry(model.nodes.length, vertical)
  const first = g.node(0)
  const last = g.node(model.nodes.length - 1)
  const path = vertical ? `M 28 ${first.y + first.h / 2} L 28 ${last.y + last.h / 2}` : `M ${first.x + first.w / 2} ${first.y + first.h / 2} L ${last.x + last.w / 2} ${last.y + last.h / 2}`
  const animate = !!inFlight?.active && !reduceMotion
  const label = `Route from my radio to the repeater: ${model.nodes.map((n) => n.label).join(', then ')}`
  return (
    <div className={vertical ? 'w-full' : 'w-full overflow-x-auto'} data-orientation={vertical ? 'vertical' : 'horizontal'}>
      <svg role="group" aria-label={label} viewBox={`0 0 ${g.width} ${g.height}`} width="100%" style={{ maxWidth: g.width, minWidth: vertical ? undefined : Math.min(g.width, 640) }} className="block">
        {model.segments.map((s, i) => (
          <SegmentMark key={i} s={s} g={g} i={i} now={now} />
        ))}
        {model.nodes.map((n, i) => (
          <NodeBox key={n.id} n={n} g={g} i={i} failed={!!inFlight?.failed && !inFlight.active} />
        ))}
        {animate && (
          <circle r={6} fill="#38bdf8" stroke="#0c4a6e" strokeWidth={1.5} data-testid="packet">
            <animateMotion dur={`${Math.max(2, model.segments.length * 1.4)}s`} repeatCount="indefinite" path={path} />
          </circle>
        )}
      </svg>
    </div>
  )
}
