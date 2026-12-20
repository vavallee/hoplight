// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import type { LinkSample } from '../../../../api/types'
import { autoBucket, bucketRows, linkRows, median, peersHeard, reboots, topPeers, traceReplyRate } from './series'

const H = 3_600_000

describe('bucketRows', () => {
  it('uses the median for gauges and the mean for rates, per bucket', () => {
    const rows = [
      { ts: 0, noise: -80, rate: 10 },
      { ts: 10, noise: -70, rate: 20 },
      { ts: 20, noise: -90, rate: 60 },
      { ts: H + 5, noise: -75, rate: null },
    ]
    const out = bucketRows(rows, H, { noise: 'median' })
    expect(out).toHaveLength(2)
    expect(out[0]).toMatchObject({ ts: H / 2, noise: -80, rate: 30 })
    expect(out[1]).toMatchObject({ noise: -75, rate: null })
  })
  it('returns rows unchanged without a bucket size', () => {
    const rows = [{ ts: 1, a: 1 }]
    expect(bucketRows(rows, 0, {})).toBe(rows)
  })
})

describe('reboots', () => {
  it('finds uptime drops and dates them to the boot', () => {
    const rows = [
      { ts: 10 * H, uptime_h: 100 },
      { ts: 11 * H, uptime_h: 101 },
      { ts: 12 * H, uptime_h: 0.5 },
      { ts: 13 * H, uptime_h: 1.5 },
    ]
    expect(reboots(rows)).toEqual([11.5 * H])
  })
})

describe('median', () => {
  it('handles odd, even and empty input', () => {
    expect(median([3, 1, 2])).toBe(2)
    expect(median([4, 1, 2, 3])).toBe(2.5)
    expect(median([])).toBeNull()
  })
})

const seg = { route: 'direct' as const, via: [] as string[], from: '', to: '', sf: null }
const links: LinkSample[] = [
  { ts: 1, peer: 'aa', source: 'trace', ok: true, tx_snr: 10, rx_snr: 11, ...seg },
  { ts: 2, peer: 'aa', source: 'trace', ok: false, ...seg },
  { ts: 3, peer: 'bb', source: 'neighbours', ok: true, rx_snr: -3, ...seg },
  { ts: 4, peer: '', source: 'trace', ok: true, tx_snr: 12, rx_snr: 12, ...seg },
  { ts: 5, peer: 'cc', source: 'trace', ok: false, ...seg },
]

describe('link helpers', () => {
  it('ranks peers by sample count and leaves out the companion', () => {
    expect(topPeers(links, 2)).toEqual([
      { peer: 'aa', samples: 2 },
      { peer: 'bb', samples: 1 },
    ])
  })
  it('turns samples into per-peer columns', () => {
    const rows = linkRows(links)
    expect(rows[0]).toEqual({ ts: 1, 'rx:aa': 11, 'tx:aa': 10, 'ok:aa': 1 })
    expect(rows[1]).toEqual({ ts: 2, 'ok:aa': 0 })
    expect(rows[2]).toEqual({ ts: 3, 'rx:bb': -3 })
    expect(rows[3]).toEqual({ ts: 4, 'rx:me': 12, 'tx:me': 12, 'ok:me': 1 })
  })
  it('counts peers heard and the trace reply rate in a window', () => {
    expect(peersHeard(links, 0, 10)).toBe(2) // cc never answered
    expect(traceReplyRate(links, 0, 10)).toBeCloseTo(1 / 3)
    expect(traceReplyRate(links, 100, 200)).toBeNull()
  })
})

describe('autoBucket', () => {
  it('grows with the span', () => {
    expect(autoBucket(24 * H)).toBe(0)
    expect(autoBucket(7 * 24 * H)).toBe(H)
    expect(autoBucket(30 * 24 * H)).toBe(6 * H)
    expect(autoBucket(90 * 24 * H)).toBe(24 * H)
  })
})

describe('peerSummaries', () => {
  it('counts trace replies and takes median SNR per neighbour in the window', async () => {
    const { peerSummaries } = await import('./series')
    const s = peerSummaries(links, 0, 10)
    expect(s.get('aa')).toEqual({ peer: 'aa', sent: 2, ok: 1, tx: 10, rx: 11, last: 1 })
    expect(s.get('bb')).toEqual({ peer: 'bb', sent: 0, ok: 0, tx: null, rx: -3, last: 3 })
    expect(s.get('cc')).toMatchObject({ sent: 1, ok: 0, last: null })
    expect(s.has('')).toBe(false)
  })
})
