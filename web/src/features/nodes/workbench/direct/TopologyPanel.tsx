// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { MARGIN_WORD, type MarginBand } from '../../../../lib/signal'
import { bandColor } from '../RouteStrip'
import { BAND_GLYPH, signed } from './MarginGauge'
import type { TopoEdge, TopologyModel, TopoNode } from './topology'

const S = 360
const C = S / 2
const R_MAX = 136

/** Line texture per band: the same textures as the route strip, so the band shows without colour. */
export const BAND_DASH: Record<MarginBand, string | undefined> = { solid: undefined, thin: '7 3', marginal: '10 4 2 4', below: '4 4', none: '1 6' }
const BANDS: MarginBand[] = ['solid', 'thin', 'marginal', 'below', 'none']

const word = (e: TopoEdge | undefined) => (!e || e.margin === null ? 'no reading' : `${signed(e.margin)} dB, ${MARGIN_WORD[e.band]}`)
const trunc = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t)

function pos(n: TopoNode) {
  return { x: C + n.x * R_MAX, y: C + n.y * R_MAX }
}

/** Legend of line textures; used by the topology and by the polar view's shapes. */
export function BandLegend({ extra }: { extra?: React.ReactNode }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-zinc-300" aria-label="Legend">
      {BANDS.map((b) => (
        <li key={b} className="inline-flex items-center gap-1.5">
          <svg width="26" height="8" aria-hidden="true">
            <line x1="1" x2="25" y1="4" y2="4" stroke={bandColor(b)} strokeWidth="2.5" strokeDasharray={BAND_DASH[b]} />
          </svg>
          {BAND_GLYPH[b]} {MARGIN_WORD[b]}
        </li>
      ))}
      {extra}
    </ul>
  )
}

export interface TopologyPanelViewProps {
  model: TopologyModel
  sel: string | null
  onSelect: (id: string) => void
}

/**
 * Ringed view centred on this repeater: ring 1 is the zero-hop neighbours (and
 * my radio when the route is direct), further rings the relays of the route in
 * use. Edge texture and colour show the band of the weaker direction, the
 * number is that margin. Neighbours are keyboard-selectable.
 */
export function TopologyPanelView({ model, sel, onSelect }: TopologyPanelViewProps) {
  const byId = new Map(model.nodes.map((n) => [n.id, n]))
  const edgeTo = new Map(model.edges.map((e) => [e.to, e]))
  const hasActive = model.edges.some((e) => e.active)
  return (
    <div className="space-y-2">
      <svg viewBox={`0 0 ${S} ${S}`} className="mx-auto block w-full max-w-md" role="group" aria-label={`Links around this repeater: ${model.edges.length} links in ${model.rings} ring${model.rings > 1 ? 's' : ''}`}>
        {Array.from({ length: model.rings }, (_, i) => (
          <circle key={i} cx={C} cy={C} r={((i + 1) / model.rings) * R_MAX} fill="none" className="stroke-zinc-800" strokeDasharray="2 4" />
        ))}
        {model.edges.map((e) => {
          const a = byId.get(e.from)
          const b = byId.get(e.to)
          if (!a || !b) return null
          const p = pos(a)
          const q = pos(b)
          return (
            <g key={`${e.from}-${e.to}`}>
              {e.active && <line x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke="#e4e4e7" strokeWidth="7" opacity="0.25" strokeLinecap="round" />}
              <line x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke={bandColor(e.band)} strokeWidth="2.5" strokeDasharray={BAND_DASH[e.band]} />
            </g>
          )
        })}
        {model.edges.map((e) => {
          const a = byId.get(e.from)
          const b = byId.get(e.to)
          if (!a || !b || e.margin === null) return null
          const p = pos(a)
          const q = pos(b)
          // Label a third of the way out from the centre so labels of neighbours on one ring do not meet.
          const x = p.x + (q.x - p.x) * 0.55
          const y = p.y + (q.y - p.y) * 0.55
          return (
            <text key={`l-${e.from}-${e.to}`} x={x} y={y - 3} textAnchor="middle" fontSize="10" fontWeight="600" fill="#f4f4f5" stroke="#09090b" strokeWidth="3" paintOrder="stroke">
              {signed(e.margin)}
            </text>
          )
        })}
        {model.nodes.map((n) => {
          const p = pos(n)
          const selectable = n.kind === 'neighbour' || n.kind === 'relay'
          const e = edgeTo.get(n.id)
          const onAxis = Math.abs(n.y) < 0.2 && n.ring >= 1
          // Nodes strung out along one horizontal line take turns above and below so their names do not run together.
          const lbl = trunc(n.label, onAxis ? 12 : 16)
          const down = onAxis ? n.ring % 2 === 1 : p.y < C + 4
          const text = (
            <text x={p.x} y={down ? p.y - 14 : p.y + 22} textAnchor="middle" fontSize="10.5" fill="#e4e4e7" stroke="#09090b" strokeWidth="3" paintOrder="stroke">
              {lbl}
            </text>
          )
          if (n.kind === 'repeater')
            return (
              <g key={n.id}>
                <circle cx={p.x} cy={p.y} r="12" fill="#10b981" stroke="#09090b" strokeWidth="2" />
                <text x={p.x} y={p.y + 4} textAnchor="middle" fontSize="11" fontWeight="700" fill="#022c22">
                  R
                </text>
                <title>{n.label}, this repeater</title>
              </g>
            )
          if (n.kind === 'self')
            return (
              <g key={n.id}>
                <rect x={p.x - 9} y={p.y - 9} width="18" height="18" rx="3" fill="#0ea5e9" stroke="#e0f2fe" strokeWidth="2" />
                <text x={p.x} y={p.y + 4} textAnchor="middle" fontSize="10" fontWeight="700" fill="#082f49">
                  me
                </text>
                {text}
                <title>{n.label}, my radio</title>
              </g>
            )
          const body = (
            <>
              <circle cx={p.x} cy={p.y} r="9" fill="#18181b" stroke={bandColor(e?.band ?? 'none')} strokeWidth="3" strokeDasharray={e?.band === 'none' || !e?.measured ? '2 2' : undefined} />
              {sel === n.id && <circle cx={p.x} cy={p.y} r="14" fill="none" stroke="#f4f4f5" strokeWidth="2" />}
              {text}
              <title>{`${n.label}: ${word(e)}`}</title>
            </>
          )
          return selectable ? (
            <g
              key={n.id}
              role="button"
              tabIndex={0}
              aria-label={`${n.label}: ${word(e)}`}
              aria-pressed={sel === n.id}
              className="cursor-pointer focus-visible:outline-2 focus-visible:outline-emerald-500"
              onClick={() => onSelect(n.id)}
              onKeyDown={(ev) => {
                if (ev.key === 'Enter' || ev.key === ' ') {
                  ev.preventDefault()
                  onSelect(n.id)
                }
              }}
            >
              {body}
            </g>
          ) : (
            <g key={n.id}>{body}</g>
          )
        })}
      </svg>
      <BandLegend extra={hasActive && <li className="inline-flex items-center gap-1.5">
        <svg width="26" height="10" aria-hidden="true">
          <line x1="1" x2="25" y1="5" y2="5" stroke="#e4e4e7" strokeWidth="8" opacity="0.25" strokeLinecap="round" />
          <line x1="1" x2="25" y1="5" y2="5" stroke="#a1a1aa" strokeWidth="2.5" />
        </svg>
        Route in use
      </li>} />
      <p className="text-[11px] text-zinc-400">Number on a line: margin over the decode limit of the weaker direction, in dB. A dashed grey ring or a dotted line has no reading.</p>
    </div>
  )
}
