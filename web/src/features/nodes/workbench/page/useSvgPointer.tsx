// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useRef, useState, type PointerEvent } from 'react'
import { setCrosshair, svgTime } from './crosshair'

/**
 * Crosshair and brush for a chart drawn as plain SVG (the hop panels). Spread
 * `props` on the <svg> (width 100%, viewBox of width `viewW`, plot from `left`
 * to `viewW - right`), draw the crosshair from useCrosshair(), and draw
 * `brushing` (the two times being dragged) as a band. A drag calls `onBrush`.
 */
export function useSvgPointer(o: { viewW: number; left: number; right: number; from: number; to: number; onBrush?: (a: number, b: number) => void }) {
  const ref = useRef<SVGSVGElement>(null)
  const [drag, setDrag] = useState<{ a: number; b: number } | null>(null)
  const timeOf = (e: PointerEvent) => {
    const r = ref.current?.getBoundingClientRect()
    return r ? svgTime(e.clientX, r, o.viewW, o.left, o.right, o.from, o.to) : null
  }
  const props = {
    ref,
    onPointerDown: (e: PointerEvent) => {
      const t = timeOf(e)
      if (o.onBrush && t !== null) {
        ;(e.currentTarget as Element).setPointerCapture?.(e.pointerId)
        setDrag({ a: t, b: t })
      }
    },
    onPointerMove: (e: PointerEvent) => {
      const t = timeOf(e)
      setCrosshair(t)
      if (drag && t !== null) setDrag({ a: drag.a, b: t })
    },
    onPointerUp: () => {
      if (drag && o.onBrush && Math.abs(drag.b - drag.a) > (o.to - o.from) / 200) o.onBrush(Math.min(drag.a, drag.b), Math.max(drag.a, drag.b))
      setDrag(null)
    },
    onPointerLeave: () => {
      setCrosshair(null)
    },
    onPointerCancel: () => setDrag(null),
  }
  return { props, brushing: drag && drag.a !== drag.b ? drag : null }
}
