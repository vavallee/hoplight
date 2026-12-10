// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { RoutePoint } from './routes'

/** Screen position of a node, or null when the view cannot place it. */
export type Project = (id: string) => [number, number] | null

export const HOP_MS = 600
export const FADE_MS = 2500
const MAX_QUEUED = 300

export interface Segment {
  from: string
  to: string
  /** Drawn dashed: a hop was skipped, or an end is an ambiguous match. */
  uncertain: boolean
}

/** Join the points the view can place, bridging over those it cannot. */
export function segments(route: RoutePoint[], project: Project): Segment[] {
  const out: Segment[] = []
  let prev: RoutePoint | null = null
  let skipped = false
  for (const p of route) {
    if (!project(p.id)) {
      skipped = true
      continue
    }
    if (prev && prev.id !== p.id) out.push({ from: prev.id, to: p.id, uncertain: skipped || !!prev.ambiguous || !!p.ambiguous })
    prev = p
    skipped = false
  }
  return out
}

interface Animation {
  segs: Segment[]
  color: string
  start: number
  dashed: boolean
}

export class PacketAnimator {
  private items: Animation[] = []

  /** Queue a route. Returns false if fewer than two of its points can be placed. */
  add(route: RoutePoint[], color: string, start: number, project: Project, dashed = false): boolean {
    const segs = segments(route, project)
    if (segs.length === 0) return false
    this.items.push({ segs, color, start, dashed })
    if (this.items.length > MAX_QUEUED) this.items.shift()
    return true
  }

  clear() {
    this.items = []
  }

  get size() {
    return this.items.length
  }

  /** Paint one frame. Positions are re-projected so pan and zoom stay correct. */
  draw(ctx: CanvasRenderingContext2D, now: number, project: Project) {
    this.items = this.items.filter((a) => now - a.start < a.segs.length * HOP_MS + FADE_MS)
    for (const a of this.items) {
      const elapsed = now - a.start
      if (elapsed < 0) continue
      const progress = elapsed / HOP_MS
      const fading = elapsed - a.segs.length * HOP_MS
      const alpha = fading > 0 ? 1 - fading / FADE_MS : 1
      ctx.strokeStyle = a.color
      ctx.fillStyle = a.color
      a.segs.forEach((s, i) => {
        if (progress <= i) return
        const from = project(s.from)
        const to = project(s.to)
        if (!from || !to) return
        const f = Math.min(1, progress - i)
        const x = from[0] + (to[0] - from[0]) * f
        const y = from[1] + (to[1] - from[1]) * f
        ctx.globalAlpha = alpha * 0.85
        ctx.lineWidth = 2.5
        ctx.setLineDash(a.dashed || s.uncertain ? [5, 5] : [])
        ctx.beginPath()
        ctx.moveTo(from[0], from[1])
        ctx.lineTo(x, y)
        ctx.stroke()
        ctx.setLineDash([])
        if (f < 1) {
          ctx.globalAlpha = 1
          ctx.beginPath()
          ctx.arc(x, y, 5, 0, Math.PI * 2)
          ctx.fill()
        }
        // Ring where the packet left each node.
        const ring = (elapsed - i * HOP_MS) / HOP_MS
        if (ring < 1) {
          ctx.globalAlpha = 1 - ring
          ctx.lineWidth = 2
          ctx.beginPath()
          ctx.arc(from[0], from[1], 6 + ring * 14, 0, Math.PI * 2)
          ctx.stroke()
        }
      })
    }
    ctx.globalAlpha = 1
  }
}
