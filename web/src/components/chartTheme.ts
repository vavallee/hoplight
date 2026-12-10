// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

/** Shared recharts styling for the dark palette: recessive grid and axes,
 * text in text inks, series in the accent. */
export const chart = {
  grid: '#27272a', // zinc-800
  axis: '#52525b', // zinc-600
  tick: { fill: '#a1a1aa', fontSize: 11 }, // zinc-400
  accent: '#34d399', // emerald-400
  accentFill: '#10b981', // emerald-500
  secondary: '#38bdf8', // sky-400
  muted: '#71717a', // zinc-500
  tooltip: {
    contentStyle: { background: '#18181b', border: '1px solid #3f3f46', borderRadius: 6, fontSize: 12, color: '#e4e4e7' },
    labelStyle: { color: '#a1a1aa' },
    itemStyle: { color: '#e4e4e7' },
    cursor: { stroke: '#52525b', fill: 'rgba(63,63,70,0.25)' },
  },
}

export function hhmm(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false })
}
