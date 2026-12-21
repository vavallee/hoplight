// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useMemo } from 'react'
import type { LinkSample, Marker } from '../../../api/types'
import { Card } from '../../../components/Card'
import { Field, Select } from '../../../components/Field'
import { marginDb } from '../../../lib/loraLimits'
import type { Row } from '../repeater/historySeries'
import { hourDayGrid, type HeatSample } from './heat'
import { HourDayHeatmap } from './HourDayHeatmap'
import { usePeerLabel } from './usePeerLabel'


/** Margin samples of one neighbour in one direction (rx: this repeater hears it; tx: it hears this repeater). */
function marginSamples(links: LinkSample[], peer: string, dir: 'rx_snr' | 'tx_snr'): HeatSample[] {
  return links.flatMap((l) => {
    if (l.peer !== peer) return []
    const m = marginDb(l[dir], l.sf)
    return m === null ? [] : [{ ts: l.ts, v: m }]
  })
}

/**
 * Hour of day by day grids: the repeater's noise floor, and one neighbour's
 * margin in each direction. A column that is darker every day is something
 * that happens at that hour (a neighbour's transmitter, daily interference, a
 * heat effect), not something the antenna did.
 */
export function Heatmaps({
  rows,
  links,
  peers,
  peer,
  onPeer,
  range,
  widened,
  markers,
  self,
}: {
  rows: Row[]
  links: LinkSample[]
  peers: string[]
  peer: string | null
  onPeer: (p: string) => void
  /** The span shown: the page's time range. */
  range: { from: number; to: number }
  /** The page range was shorter than hour-of-day maps need, so more days are shown. */
  widened?: boolean
  markers: Marker[]
  /** The name of this page's repeater. */
  self: string
}) {
  const label = usePeerLabel()
  const noise = useMemo(() => hourDayGrid(rows.flatMap((r) => (typeof r.noise === 'number' ? [{ ts: r.ts, v: r.noise }] : [])), range), [rows, range])
  const rx = useMemo(() => hourDayGrid(peer ? marginSamples(links, peer, 'rx_snr') : [], range), [links, peer, range])
  const tx = useMemo(() => hourDayGrid(peer ? marginSamples(links, peer, 'tx_snr') : [], range), [links, peer, range])
  const name = peer ? label(peer) : 'the neighbour'
  return (
    <Card
      title="By hour of day"
      subtitle={`Each cell is the median of the readings in that hour. A column that is darker or weaker every day is the time of day, not the antenna. Shows the page's time range${widened ? ', widened to three days because hour-of-day maps need several days' : ''}.`}
    >
      <div className="space-y-3">
        <HourDayHeatmap title="Noise floor at the repeater" hint="Background level by hour of day; the scale runs from the lowest to the highest value shown" grid={noise} kind="noise" unit="dBm" digits={0} markers={markers} />
        <Field label="Neighbour for the link maps">
          {(id) => (
            <Select id={id} value={peer ?? ''} onChange={(e) => onPeer(e.target.value)} disabled={peers.length === 0} className="max-w-sm">
              {peers.length === 0 && <option value="">No neighbours with readings</option>}
              {peers.map((p) => (
                <option key={p} value={p}>
                  {label(p)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <div className="grid gap-3 xl:grid-cols-2">
          <HourDayHeatmap title={`${self} hears ${name}`} hint="Margin over the decode limit, from trace and neighbour-table readings" grid={rx} kind="margin" unit="dB" markers={markers} />
          <HourDayHeatmap title={`${name} hears ${self}`} hint="Margin over the decode limit at the neighbour" grid={tx} kind="margin" unit="dB" markers={markers} />
        </div>
      </div>
    </Card>
  )
}
