// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { ReactElement } from 'react'
import { ReferenceLine } from 'recharts'
import type { Marker } from '../../../api/types'
import { absoluteTime } from '../../../lib/format'
import { KIND_STYLE, markerAt, markersIn, markerTag } from './markers'

const INK = '#e4e4e7' // zinc-200

/**
 * Vertical lines for markers on a recharts time chart (x axis in Unix ms):
 * one per marker inside `domain`, with the kind pattern (see KIND_STYLE) and
 * the tag (kind letter and id, e.g. A12) at the top. Put the result among the
 * chart's children; MarkerLegend spells the tags out.
 */
export function markerLines(markers: Marker[] | undefined, domain: [number, number]): ReactElement[] {
  return markersIn(markers ?? [], domain).map((m) => (
    <ReferenceLine
      key={`marker-${m.id}`}
      x={markerAt(m)}
      stroke={INK}
      strokeWidth={1.25}
      strokeOpacity={0.8}
      strokeDasharray={KIND_STYLE[m.kind].dash}
      ifOverflow="hidden"
      label={{ value: markerTag(m), position: 'insideTopRight', fill: INK, fontSize: 10, fontWeight: 600 }}
    />
  ))
}

function Swatch({ dash, stroke = INK }: { dash: string; stroke?: string }) {
  return (
    <svg width="26" height="10" viewBox="0 0 26 10" aria-hidden="true" className="shrink-0">
      <line x1="1" y1="5" x2="25" y2="5" stroke={stroke} strokeWidth="1.5" strokeDasharray={dash === 'none' ? undefined : dash} />
    </svg>
  )
}

/**
 * What the lines on the charts mean: tag, line pattern, kind, label and time.
 * Kind is told by pattern and letter, never by colour alone. Reboots are drawn
 * as grey dashes with the word "reboot".
 */
export function MarkerLegend({ markers, domain, className }: { markers: Marker[]; domain?: [number, number]; className?: string }) {
  const shown = domain ? markersIn(markers, domain) : [...markers].sort((a, b) => markerAt(a) - markerAt(b))
  return (
    <div className={className}>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-zinc-400" aria-label="Lines on the charts">
        {shown.map((m) => (
          <li key={m.id} className="flex min-w-0 items-center gap-1.5">
            <Swatch dash={KIND_STYLE[m.kind].dash} />
            <span className="font-mono font-semibold text-zinc-200">{markerTag(m)}</span>
            <span>{KIND_STYLE[m.kind].word}</span>
            <span className="max-w-56 truncate text-zinc-300" title={m.label}>
              {m.label}
            </span>
            <span className="whitespace-nowrap text-zinc-400">{absoluteTime(markerAt(m))}</span>
          </li>
        ))}
        <li className="flex items-center gap-1.5">
          <Swatch dash="3 3" stroke="#a1a1aa" />
          <span>reboot (uptime fell)</span>
        </li>
      </ul>
    </div>
  )
}
