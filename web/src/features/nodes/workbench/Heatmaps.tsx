// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useMemo } from 'react'
import type { LinkSample, Marker } from '../../../api/types'
import { Card } from '../../../components/Card'
import { Field, Segmented, Select } from '../../../components/Field'
import { marginDb } from '../../../lib/loraLimits'
import type { Row } from '../repeater/historySeries'
import { hourDayGrid, type HeatSample } from './heat'
import { HourDayHeatmap } from './HourDayHeatmap'
import { usePeerLabel } from './usePeerLabel'

const D = 86_400_000
export const HEAT_DAYS = [7, 14, 30] as const

/** Margin samples of one neighbour in one direction (rx: the repeater hears it; tx: it hears the repeater). */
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
  days,
  onDays,
  now,
  markers,
}: {
  rows: Row[]
  links: LinkSample[]
  peers: string[]
  peer: string | null
  onPeer: (p: string) => void
  days: number
  onDays: (d: number) => void
  now: number
  markers: Marker[]
}) {
  const label = usePeerLabel()
  const range = useMemo(() => ({ from: now - days * D, to: now }), [now, days])
  const noise = useMemo(() => hourDayGrid(rows.flatMap((r) => (typeof r.noise === 'number' ? [{ ts: r.ts, v: r.noise }] : [])), range), [rows, range])
  const rx = useMemo(() => hourDayGrid(peer ? marginSamples(links, peer, 'rx_snr') : [], range), [links, peer, range])
  const tx = useMemo(() => hourDayGrid(peer ? marginSamples(links, peer, 'tx_snr') : [], range), [links, peer, range])
  const name = peer ? label(peer) : 'the neighbour'
  return (
    <Card
      title="By hour of day"
      subtitle="Each cell is the median of the readings in that hour. A column that is darker or weaker every day is the time of day, not the antenna"
      actions={<Segmented label="Days shown" size="xs" value={days} onChange={onDays} options={HEAT_DAYS.map((d) => ({ value: d, label: `${d} d` }))} />}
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
          <HourDayHeatmap title={`Repeater hears ${name}`} hint="Margin over the decode limit, from trace and neighbour-table readings" grid={rx} kind="margin" unit="dB" markers={markers} />
          <HourDayHeatmap title={`${name} hears the repeater`} hint="Margin over the decode limit at the neighbour" grid={tx} kind="margin" unit="dB" markers={markers} />
        </div>
      </div>
    </Card>
  )
}
