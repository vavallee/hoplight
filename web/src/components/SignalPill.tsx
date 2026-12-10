// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import clsx from 'clsx'
import { LEVEL_PILL, rssiLevel, snrLevel } from '../lib/signal'

const pill = 'inline-flex items-center rounded px-1.5 py-0.5 font-mono text-[11px] leading-4 ring-1 ring-inset tabular-nums whitespace-nowrap'

export function SnrPill({ snr, className }: { snr: number | null | undefined; className?: string }) {
  const level = snrLevel(snr)
  if (level === 'unknown') return <span className="text-xs text-zinc-500">—</span>
  return (
    <span className={clsx(pill, LEVEL_PILL[level], className)} title={`SNR ${snr} dB (${level})`} data-level={level}>
      {(snr as number).toFixed(Number.isInteger(snr) ? 0 : 1)} dB
    </span>
  )
}

export function RssiPill({ rssi, className }: { rssi: number | null | undefined; className?: string }) {
  const level = rssiLevel(rssi)
  if (level === 'unknown') return <span className="text-xs text-zinc-500">—</span>
  return (
    <span className={clsx(pill, LEVEL_PILL[level], className)} title={`RSSI ${rssi} dBm (${level})`} data-level={level}>
      {rssi} dBm
    </span>
  )
}

export function SignalPair({ snr, rssi }: { snr: number | null | undefined; rssi: number | null | undefined }) {
  return (
    <span className="inline-flex items-center gap-1">
      <SnrPill snr={snr} />
      {rssi !== null && rssi !== undefined && <RssiPill rssi={rssi} />}
    </span>
  )
}
