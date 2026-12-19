// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it, vi } from 'vitest'
import { FADE_MS, HOP_MS, PacketAnimator, segments } from './animator'
import type { Project } from './animator'

const at: Record<string, [number, number]> = { a: [0, 0], b: [100, 0], c: [100, 100] }
const project: Project = (id) => at[id] ?? null

function fakeContext() {
  const calls: string[] = []
  const ctx = {
    globalAlpha: 1,
    lineWidth: 0,
    strokeStyle: '',
    fillStyle: '',
    setLineDash: vi.fn((d: number[]) => calls.push(`dash:${d.length}`)),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn((x: number, y: number) => calls.push(`line:${x},${y}`)),
    stroke: vi.fn(() => calls.push('stroke')),
    arc: vi.fn(),
    fill: vi.fn(() => calls.push('fill')),
  }
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls, raw: ctx }
}

describe('segments', () => {
  it('joins consecutive placeable points', () => {
    expect(segments([{ id: 'a' }, { id: 'b' }, { id: 'c' }], project)).toEqual([
      { from: 'a', to: 'b', uncertain: false },
      { from: 'b', to: 'c', uncertain: false },
    ])
  })

  it('bridges over a point the view cannot place and marks the bridge uncertain', () => {
    expect(segments([{ id: 'a' }, { id: 'unknown' }, { id: 'c' }], project)).toEqual([{ from: 'a', to: 'c', uncertain: true }])
  })

  it('marks segments touching an ambiguous match', () => {
    const segs = segments([{ id: 'a' }, { id: 'b', ambiguous: true }, { id: 'c' }], project)
    expect(segs.map((s) => s.uncertain)).toEqual([true, true])
  })

  it('does not draw a point to itself', () => {
    expect(segments([{ id: 'a' }, { id: 'a' }], project)).toEqual([])
  })

  it('has nothing to draw for a single point or an empty route', () => {
    expect(segments([{ id: 'a' }], project)).toEqual([])
    expect(segments([], project)).toEqual([])
  })
})

describe('PacketAnimator', () => {
  it('refuses a route with fewer than two placeable points', () => {
    const anim = new PacketAnimator()
    expect(anim.add([{ id: 'a' }, { id: 'unknown' }], '#fff', 0, project)).toBe(false)
    expect(anim.size).toBe(0)
  })

  it('keeps at most 300 animations, dropping the oldest', () => {
    const anim = new PacketAnimator()
    for (let i = 0; i < 305; i++) anim.add([{ id: 'a' }, { id: 'b' }], '#fff', i, project)
    expect(anim.size).toBe(300)
    anim.clear()
    expect(anim.size).toBe(0)
  })

  it('forgets an animation once it has finished fading', () => {
    const anim = new PacketAnimator()
    anim.add([{ id: 'a' }, { id: 'b' }], '#fff', 1000, project)
    const { ctx } = fakeContext()
    anim.draw(ctx, 1000 + HOP_MS + FADE_MS - 1, project)
    expect(anim.size).toBe(1)
    anim.draw(ctx, 1000 + HOP_MS + FADE_MS, project)
    expect(anim.size).toBe(0)
  })

  it('draws nothing before an animation starts', () => {
    const anim = new PacketAnimator()
    anim.add([{ id: 'a' }, { id: 'b' }], '#fff', 5000, project)
    const { ctx, raw } = fakeContext()
    anim.draw(ctx, 4000, project)
    expect(raw.stroke).not.toHaveBeenCalled()
    expect(anim.size).toBe(1)
  })

  it('moves the packet part-way along the first hop', () => {
    const anim = new PacketAnimator()
    anim.add([{ id: 'a' }, { id: 'b' }], '#fff', 0, project)
    const { ctx, calls } = fakeContext()
    anim.draw(ctx, HOP_MS / 2, project)
    expect(calls).toContain('line:50,0')
    expect(calls).toContain('fill')
  })

  it('draws the second hop only after the first has completed', () => {
    const anim = new PacketAnimator()
    anim.add([{ id: 'a' }, { id: 'b' }, { id: 'c' }], '#fff', 0, project)
    const early = fakeContext()
    anim.draw(early.ctx, HOP_MS - 1, project)
    expect(early.calls.some((c) => c.startsWith('line:100,'))).toBe(false)
    const later = fakeContext()
    anim.draw(later.ctx, HOP_MS * 1.5, project)
    expect(later.calls).toContain('line:100,50')
  })

  it('dashes uncertain hops and animations asked to be dashed', () => {
    const solid = new PacketAnimator()
    solid.add([{ id: 'a' }, { id: 'b' }], '#fff', 0, project)
    const s = fakeContext()
    solid.draw(s.ctx, 10, project)
    expect(s.calls).toContain('dash:0')
    expect(s.calls).not.toContain('dash:2')

    const dashed = new PacketAnimator()
    dashed.add([{ id: 'a' }, { id: 'b' }], '#fff', 0, project, true)
    const d = fakeContext()
    dashed.draw(d.ctx, 10, project)
    expect(d.calls).toContain('dash:2')
  })

  it('skips a segment whose node has since gone off screen', () => {
    const anim = new PacketAnimator()
    anim.add([{ id: 'a' }, { id: 'b' }], '#fff', 0, project)
    const { ctx, raw } = fakeContext()
    anim.draw(ctx, 100, (id) => (id === 'a' ? [0, 0] : null))
    expect(raw.stroke).not.toHaveBeenCalled()
  })

  it('leaves the canvas opaque afterwards', () => {
    const anim = new PacketAnimator()
    anim.add([{ id: 'a' }, { id: 'b' }], '#fff', 0, project)
    const { ctx, raw } = fakeContext()
    anim.draw(ctx, HOP_MS + FADE_MS / 2, project)
    expect(raw.globalAlpha).toBe(1)
  })
})
