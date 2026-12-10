// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import clsx from 'clsx'
import { History } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../api/client'
import { useRadio } from '../../api/hooks'
import type { PacketEvent, TraceResult } from '../../api/types'
import { wsClient } from '../../api/ws'
import { Button } from '../../components/Button'
import { Switch } from '../../components/Field'
import { PacketAnimator, type Project } from './animator'
import { packetRoute, traceRoute, type RoutePoint } from './routes'

const ADVERT = 4
const KINDS = [
  { label: 'Advert', color: '#34d399', type: ADVERT },
  { label: 'Channel', color: '#38bdf8', type: 5 },
  { label: 'Direct', color: '#a78bfa', type: 2 },
  { label: 'Trace', color: '#fbbf24', type: 9 },
]
const OTHER_COLOR = '#a1a1aa'
const FAILED_COLOR = '#f87171'
const REPLAY_GAP_MS = 250

const colorOf = (type: number) => KINDS.find((k) => k.type === type)?.color ?? OTHER_COLOR

function motionAllowed(): boolean {
  return !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

/** Canvas overlay that animates heard packets along their relay paths, plus its
 * controls. The parent must be positioned and the same size as the view that
 * `project` returns coordinates for. */
export function LivePackets({ project, className }: { project: Project; className?: string }) {
  const selfKey = useRadio().data?.state.self?.public_key ?? ''
  const [enabled, setEnabled] = useState(motionAllowed)
  const [counts, setCounts] = useState({ heard: 0, drawn: 0 })
  const [replaying, setReplaying] = useState(false)
  const [replayNote, setReplayNote] = useState('')

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const animator = useRef(new PacketAnimator())
  const frame = useRef(0)
  // Latest values for callbacks that outlive a render.
  const live = useRef({ project, selfKey })
  useEffect(() => {
    live.current = { project, selfKey }
  }, [project, selfKey])

  const wake = useCallback(() => {
    if (frame.current) return
    const tick = () => {
      frame.current = 0
      const canvas = canvasRef.current
      const ctx = canvas?.getContext('2d')
      if (!canvas || !ctx) return
      const ratio = window.devicePixelRatio || 1
      const w = Math.round(canvas.clientWidth * ratio)
      const h = Math.round(canvas.clientHeight * ratio)
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w
        canvas.height = h
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      ctx.clearRect(0, 0, canvas.clientWidth, canvas.clientHeight)
      animator.current.draw(ctx, performance.now(), live.current.project)
      if (animator.current.size > 0) frame.current = requestAnimationFrame(tick)
    }
    frame.current = requestAnimationFrame(tick)
  }, [])

  const play = useCallback(
    (route: RoutePoint[], color: string, delay = 0, dashed = false): boolean => {
      const ok = route.length > 0 && animator.current.add(route, color, performance.now() + delay, live.current.project, dashed)
      if (ok) wake()
      return ok
    },
    [wake],
  )

  useEffect(() => {
    if (!enabled) return
    const anim = animator.current
    const canvas = canvasRef.current
    const unsubscribe = wsClient.subscribe((e) => {
      const { selfKey } = live.current
      if (!selfKey) return
      if (e.type === 'packet.rx') {
        const p = e.data as PacketEvent
        const drawn = play(packetRoute(p, selfKey), colorOf(p.payload_type))
        setCounts((c) => ({ heard: c.heard + 1, drawn: c.drawn + (drawn ? 1 : 0) }))
        setReplayNote('')
      } else if (e.type === 'trace.result') {
        // The raw radio push shares this event type and has no id.
        const t = e.data as Partial<TraceResult>
        if (!t.id || !t.resolved) return
        play(traceRoute(t.resolved, selfKey), t.ok ? colorOf(9) : FAILED_COLOR, 0, !t.ok)
      }
    })
    return () => {
      unsubscribe()
      anim.clear()
      cancelAnimationFrame(frame.current)
      frame.current = 0
      if (canvas && canvas.width > 0) canvas.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height)
    }
  }, [enabled, play])

  const replay = async () => {
    const { selfKey } = live.current
    if (!selfKey) return
    setReplaying(true)
    setReplayNote('')
    try {
      const packets = await api.packets({ since: '1h', limit: 200 })
      let drawn = 0
      for (const p of [...packets].sort((a, b) => a.received_at - b.received_at)) {
        if (play(packetRoute(p, selfKey), colorOf(p.payload_type), drawn * REPLAY_GAP_MS)) drawn++
      }
      setReplayNote(`Replaying ${drawn} of ${packets.length} packets`)
    } catch {
      setReplayNote('Could not load packets')
    } finally {
      setReplaying(false)
    }
  }

  return (
    <>
      <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 z-[5] h-full w-full" aria-hidden="true" />
      <div className={clsx('absolute z-10 space-y-1.5 rounded-lg border border-zinc-800 bg-zinc-900/95 px-3 py-2 text-[11px] text-zinc-300 shadow-xl backdrop-blur', className)}>
        <div className="flex items-center gap-3">
          <span className="font-medium text-zinc-100">Live packets</span>
          <Switch checked={enabled} onChange={setEnabled} label="Animate live packets" />
          <Button size="sm" icon={<History className="h-3.5 w-3.5" />} onClick={() => void replay()} disabled={!enabled || replaying || !selfKey}>
            Replay 1 h
          </Button>
        </div>
        <div className="hidden flex-wrap gap-x-3 gap-y-1 sm:flex">
          {KINDS.map((k) => (
            <span key={k.label} className="inline-flex items-center gap-1">
              <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: k.color }} />
              {k.label}
            </span>
          ))}
          <span className="inline-flex items-center gap-1">
            <span aria-hidden="true" className="w-4 border-t-2 border-dashed border-zinc-400" />
            Uncertain or failed
          </span>
        </div>
        <p className="text-zinc-400" role="status">
          {replayNote || `${counts.drawn} of ${counts.heard} heard packets drawn`}
        </p>
      </div>
    </>
  )
}
