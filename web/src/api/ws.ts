// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { WsEvent } from './types'

export type WsStatus = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'closed'

export interface WsSnapshot {
  status: WsStatus
  attempts: number
  lastEventAt: number | null
  nextRetryAt: number | null
}

type EventListener = (e: WsEvent) => void
type StatusListener = () => void

export interface WsClientOptions {
  url?: string
  /** Factory so tests can inject a fake socket. */
  createSocket?: (url: string) => WebSocket
  baseDelayMs?: number
  maxDelayMs?: number
  /** Called after this many consecutive failures without a hello, e.g. to
   * re-check the session (an expired session shows up as failed upgrades). */
  onRepeatedFailure?: () => void
  failureThreshold?: number
  random?: () => number
}

/** Exponential backoff with full jitter in [delay/2, delay]. */
export function backoffDelay(attempt: number, base: number, max: number, random: () => number = Math.random): number {
  const d = Math.min(max, base * 2 ** Math.max(0, attempt))
  return Math.round(d / 2 + (random() * d) / 2)
}

function defaultUrl(): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${proto}//${window.location.host}/api/v1/ws`
}

/**
 * WsClient owns the single shared WebSocket. It reconnects with exponential
 * backoff and fans events out to listeners. The UI reads its status through
 * subscribeStatus/getSnapshot (useSyncExternalStore).
 */
export class WsClient {
  private sock: WebSocket | null = null
  private listeners = new Set<EventListener>()
  private statusListeners = new Set<StatusListener>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private stopped = true
  private failures = 0
  private gotHello = false
  private connectedOnce = false
  private snapshot: WsSnapshot = { status: 'idle', attempts: 0, lastEventAt: null, nextRetryAt: null }
  private readonly opts: Required<Omit<WsClientOptions, 'url' | 'onRepeatedFailure'>> & Pick<WsClientOptions, 'url'>
  /** Called on every (re)connect after the first, so caches can resync. */
  onReconnect: (() => void) | null = null
  /** Called once after `failureThreshold` consecutive failed connects. */
  onRepeatedFailure: (() => void) | null = null

  constructor(opts: WsClientOptions = {}) {
    this.opts = {
      url: opts.url,
      createSocket: opts.createSocket ?? ((u) => new WebSocket(u)),
      baseDelayMs: opts.baseDelayMs ?? 1000,
      maxDelayMs: opts.maxDelayMs ?? 30000,
      failureThreshold: opts.failureThreshold ?? 3,
      random: opts.random ?? Math.random,
    }
    this.onRepeatedFailure = opts.onRepeatedFailure ?? null
  }

  getSnapshot = (): WsSnapshot => this.snapshot

  subscribeStatus = (fn: StatusListener): (() => void) => {
    this.statusListeners.add(fn)
    return () => this.statusListeners.delete(fn)
  }

  subscribe(fn: EventListener): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  private setSnap(p: Partial<WsSnapshot>) {
    this.snapshot = { ...this.snapshot, ...p }
    for (const fn of this.statusListeners) fn()
  }

  start() {
    if (!this.stopped) return
    this.stopped = false
    this.open()
  }

  stop() {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    const s = this.sock
    this.sock = null
    if (s) {
      s.onclose = null
      s.onerror = null
      s.onmessage = null
      s.onopen = null
      try {
        s.close(1000)
      } catch {
        // ignore
      }
    }
    this.setSnap({ status: 'closed', nextRetryAt: null })
  }

  /** Drop the current socket and reconnect now (e.g. after re-login). */
  reconnectNow() {
    if (this.stopped) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.sock?.close()
  }

  private open() {
    if (this.stopped) return
    this.gotHello = false
    this.setSnap({ status: this.connectedOnce ? 'reconnecting' : 'connecting', nextRetryAt: null })
    let s: WebSocket
    try {
      s = this.opts.createSocket(this.opts.url ?? defaultUrl())
    } catch {
      this.scheduleRetry()
      return
    }
    this.sock = s
    s.onmessage = (msg) => this.handleMessage(msg.data)
    s.onclose = () => {
      if (this.sock !== s) return
      this.sock = null
      this.scheduleRetry()
    }
    s.onerror = () => {
      // onclose follows; nothing to do here.
    }
  }

  handleMessage(raw: unknown) {
    if (typeof raw !== 'string') return
    let e: WsEvent
    try {
      e = JSON.parse(raw) as WsEvent
    } catch {
      return
    }
    if (!e || typeof e.type !== 'string') return
    if (e.type === 'hello') {
      this.gotHello = true
      this.failures = 0
      const wasConnected = this.connectedOnce
      this.connectedOnce = true
      this.setSnap({ status: 'open', attempts: 0 })
      if (wasConnected) this.onReconnect?.()
    }
    this.setSnap({ lastEventAt: Date.now() })
    for (const fn of this.listeners) {
      try {
        fn(e)
      } catch (err) {
        console.error('ws listener failed', err)
      }
    }
  }

  private scheduleRetry() {
    if (this.stopped) return
    if (!this.gotHello) {
      this.failures++
      if (this.failures === this.opts.failureThreshold) this.onRepeatedFailure?.()
    }
    const attempt = this.gotHello ? 0 : this.failures - 1
    const delay = backoffDelay(attempt, this.opts.baseDelayMs, this.opts.maxDelayMs, this.opts.random)
    this.setSnap({ status: 'reconnecting', attempts: this.failures, nextRetryAt: Date.now() + delay })
    this.timer = setTimeout(() => {
      this.timer = null
      this.open()
    }, delay)
  }
}

export const wsClient = new WsClient()
