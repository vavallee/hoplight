// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useState } from 'react'
import { ReferenceArea } from 'recharts'
import { setCrosshair } from './crosshair'

/** What the recharts mouse handlers pass: the x value under the pointer. */
interface ChartMouse {
  activeLabel?: unknown
}
const at = (s: ChartMouse): number | undefined => (typeof s.activeLabel === 'number' ? s.activeLabel : undefined)

/**
 * Brush and crosshair for one recharts time chart. Spread `handlers` on the
 * chart and put `area` among its children. A drag across the plot calls
 * `onBrush(from, to)`, which sets the page's range (every chart follows); a
 * drag narrower than a two-hundredth of the axis is a click. Hovering publishes
 * the time to the page's linked crosshair.
 */
export function useBrush(domain: [number, number], onBrush?: (from: number, to: number) => void) {
  const [drag, setDrag] = useState<{ a: number; b: number } | null>(null)
  const handlers = {
    onMouseDown: (s: ChartMouse) => {
      const v = at(s)
      if (onBrush && v !== undefined) setDrag({ a: v, b: v })
    },
    onMouseMove: (s: ChartMouse) => {
      const v = at(s)
      setCrosshair(v ?? null)
      if (drag && v !== undefined) setDrag({ a: drag.a, b: v })
    },
    onMouseUp: () => {
      if (drag && onBrush && Math.abs(drag.b - drag.a) > (domain[1] - domain[0]) / 200) onBrush(Math.min(drag.a, drag.b), Math.max(drag.a, drag.b))
      setDrag(null)
    },
    onMouseLeave: () => {
      setDrag(null)
      setCrosshair(null)
    },
  }
  const area = drag && drag.a !== drag.b ? <ReferenceArea x1={drag.a} x2={drag.b} fill="#34d399" fillOpacity={0.12} stroke="#34d399" strokeOpacity={0.4} /> : null
  return { handlers, area }
}
