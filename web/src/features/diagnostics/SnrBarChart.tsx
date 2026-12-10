// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { snrColor } from '../../lib/signal'

export interface SnrBar {
  label: string
  snr: number
}

/** Per-hop SNR bars coloured on the shared scale (>= 5 good, -5..5 fair, < -5 poor). */
export function SnrBarChart({ data, height = 200, label = 'Per-hop SNR' }: { data: SnrBar[]; height?: number; label?: string }) {
  if (data.length === 0) return null
  return (
    <figure aria-label={label} className="w-full">
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={data} margin={{ top: 8, right: 8, bottom: 4, left: -16 }}>
          <CartesianGrid stroke="#27272a" vertical={false} />
          <XAxis dataKey="label" tick={{ fill: '#a1a1aa', fontSize: 11 }} interval={0} tickLine={false} axisLine={{ stroke: '#3f3f46' }} />
          <YAxis tick={{ fill: '#a1a1aa', fontSize: 11 }} tickLine={false} axisLine={false} unit=" dB" width={56} />
          <ReferenceLine y={5} stroke="#34d399" strokeDasharray="3 3" strokeOpacity={0.4} />
          <ReferenceLine y={-5} stroke="#f87171" strokeDasharray="3 3" strokeOpacity={0.4} />
          <ReferenceLine y={0} stroke="#52525b" />
          <Tooltip
            cursor={{ fill: '#27272a', opacity: 0.6 }}
            contentStyle={{ background: '#18181b', border: '1px solid #3f3f46', borderRadius: 6, fontSize: 12 }}
            labelStyle={{ color: '#e4e4e7' }}
            itemStyle={{ color: '#e4e4e7' }}
            formatter={(v) => [`${typeof v === 'number' ? v.toFixed(2) : String(v)} dB`, 'SNR']}
          />
          <Bar dataKey="snr" isAnimationActive={false} radius={[3, 3, 0, 0]}>
            {data.map((d, i) => (
              <Cell key={i} fill={snrColor(d.snr)} />
            ))}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
      <figcaption className="sr-only">
        {data.map((d) => `${d.label}: ${d.snr} dB`).join('; ')}
      </figcaption>
    </figure>
  )
}
