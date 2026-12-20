// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { PolarPlot, type PolarShape } from '../../../../components/PolarPlot'
import { formatDistance, type UnitSystem } from '../../../../lib/format'
import { MARGIN_WORD, type MarginBand } from '../../../../lib/signal'
import { bandColor } from '../RouteStrip'
import { BAND_GLYPH, signed } from './MarginGauge'
import type { PolarMarkModel } from './topology'

/** Marker shape per band: a second channel besides colour. */
export const BAND_SHAPE: Record<MarginBand, PolarShape> = { solid: 'circle', thin: 'square', marginal: 'diamond', below: 'triangle', none: 'ring' }
const SHAPE_GLYPH: Record<PolarShape, string> = { circle: '●', square: '■', diamond: '◆', triangle: '▲', ring: '◌' }

export interface PolarPanelViewProps {
  marks: PolarMarkModel[]
  /** Names of neighbours with no position. */
  unplaced: string[]
  /** This repeater has no position, so nothing can be placed. */
  noOrigin: boolean
  onSelect: (id: string) => void
  units: UnitSystem
}

const title = (m: PolarMarkModel, units: UnitSystem) => `${m.label}: ${formatDistance(m.km, units)} at ${Math.round(m.bearing)}°, ${m.margin === null ? 'no reading' : `${signed(m.margin)} dB, ${MARGIN_WORD[m.band]}`}`

/**
 * Neighbours by bearing and distance from this repeater. Marker colour and
 * shape give the margin band (weaker direction); the shaded wedge reaches the
 * farthest neighbour in its 30 degree sector. Answers "which direction is weak".
 */
export function PolarPanelView({ marks, unplaced, noOrigin, onSelect, units }: PolarPanelViewProps) {
  const note = unplaced.length > 0 && <p className="text-[11px] text-zinc-400">{unplaced.length} not shown: no position ({unplaced.join(', ')})</p>
  if (noOrigin)
    return (
      <div className="space-y-1 text-xs text-zinc-300">
        <p>This repeater has no position, so bearing and distance cannot be worked out. Its advert has to carry one.</p>
        {note}
      </div>
    )
  if (marks.length === 0)
    return (
      <div className="space-y-1 text-xs text-zinc-300">
        <p>No neighbour has a position.</p>
        {note}
      </div>
    )
  return (
    <div className="space-y-2">
      <PolarPlot
        ariaLabel="Neighbours of this repeater by bearing and distance, marked by margin"
        units={units}
        onSelect={onSelect}
        points={marks.map((m) => ({ id: m.id, km: m.km, bearing: m.bearing, color: bandColor(m.band), shape: BAND_SHAPE[m.band], title: title(m, units), selected: m.selected }))}
      />
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-zinc-300" aria-label="Legend">
        {(['solid', 'thin', 'marginal', 'below', 'none'] as const).map((b) => (
          <li key={b}>
            <span aria-hidden="true" style={{ color: bandColor(b) }}>
              {SHAPE_GLYPH[BAND_SHAPE[b]]}
            </span>{' '}
            {BAND_GLYPH[b]} {MARGIN_WORD[b]}
          </li>
        ))}
      </ul>
      {note}
    </div>
  )
}
