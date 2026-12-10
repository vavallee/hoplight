// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { backoffDelay, WsClient } from './ws'

class FakeSocket {
  onmessage: ((e: { data: unknown }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null
  onopen: (() => void) | null = null
  closed = false
  close() {
    this.closed = true
    this.onclose?.()
  }
  emit(obj: unknown) {
    this.onmessage?.({ data: JSON.stringify(obj) })
  }
}

describe('backoffDelay', () => {
  it('grows exponentially and caps', () => {
    const r = () => 1
    expect(backoffDelay(0, 1000, 30000, r)).toBe(1000)
    expect(backoffDelay(1, 1000, 30000, r)).toBe(2000)
    expect(backoffDelay(3, 1000, 30000, r)).toBe(8000)
    expect(backoffDelay(10, 1000, 30000, r)).toBe(30000)
    expect(backoffDelay(3, 1000, 30000, () => 0)).toBe(4000) // jitter floor = half
  })
})

describe('WsClient', () => {
  let sockets: FakeSocket[]
  beforeEach(() => {
    vi.useFakeTimers()
    sockets = []
  })
  afterEach(() => vi.useRealTimers())

  const make = (extra: Partial<ConstructorParameters<typeof WsClient>[0]> = {}) =>
    new WsClient({
      url: 'ws://test/api/v1/ws',
      createSocket: () => {
        const s = new FakeSocket()
        sockets.push(s)
        return s as unknown as WebSocket
      },
      random: () => 1,
      ...extra,
    })

  it('dispatches events and reports open after hello', () => {
    const c = make()
    const got: string[] = []
    c.subscribe((e) => got.push(e.type))
    c.start()
    expect(c.getSnapshot().status).toBe('connecting')
    sockets[0].emit({ seq: 0, type: 'hello', ts: '', data: {} })
    sockets[0].emit({ seq: 1, type: 'packet.rx', ts: '', data: {} })
    expect(got).toEqual(['hello', 'packet.rx'])
    expect(c.getSnapshot().status).toBe('open')
    c.stop()
  })

  it('reconnects with increasing backoff and fires onRepeatedFailure', () => {
    const fail = vi.fn()
    const c = make({ onRepeatedFailure: fail, failureThreshold: 2 })
    c.start()
    sockets[0].close()
    expect(c.getSnapshot().status).toBe('reconnecting')
    vi.advanceTimersByTime(999)
    expect(sockets).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(sockets).toHaveLength(2)
    sockets[1].close()
    expect(fail).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(1999)
    expect(sockets).toHaveLength(2)
    vi.advanceTimersByTime(1)
    expect(sockets).toHaveLength(3)
    c.stop()
  })

  it('calls onReconnect after a later successful hello and resets backoff', () => {
    const c = make()
    const onRe = vi.fn()
    c.onReconnect = onRe
    c.start()
    sockets[0].emit({ type: 'hello', seq: 0, ts: '', data: {} })
    expect(onRe).not.toHaveBeenCalled()
    sockets[0].close()
    vi.advanceTimersByTime(1000)
    sockets[1].emit({ type: 'hello', seq: 0, ts: '', data: {} })
    expect(onRe).toHaveBeenCalledOnce()
    expect(c.getSnapshot().attempts).toBe(0)
    c.stop()
  })

  it('stop prevents further reconnects', () => {
    const c = make()
    c.start()
    c.stop()
    vi.advanceTimersByTime(60000)
    expect(sockets).toHaveLength(1)
    expect(c.getSnapshot().status).toBe('closed')
  })

  it('ignores malformed frames', () => {
    const c = make()
    const fn = vi.fn()
    c.subscribe(fn)
    c.handleMessage('not json')
    c.handleMessage(42)
    c.handleMessage(JSON.stringify({ nope: true }))
    expect(fn).not.toHaveBeenCalled()
  })
})
