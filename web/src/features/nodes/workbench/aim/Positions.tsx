// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { Flag } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Gate } from '../../../../auth/Gate'
import { Button } from '../../../../components/Button'
import { Input } from '../../../../components/Field'
import { MIN_SAMPLES } from '../compare'
import { fmtMargin } from './Meter'
import type { Ranking, Summary } from './model'

/** The label form that opens on "Mark position". Enter saves, Escape cancels. */
export function MarkForm({ summary, saving, onSave, onCancel }: { summary: Summary; saving: boolean; onSave: (label: string) => void; onCancel: () => void }) {
  const [label, setLabel] = useState('')
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => ref.current?.focus(), [])
  const trimmed = label.trim()
  const few = summary.n < MIN_SAMPLES
  return (
    <form
      className="space-y-3 rounded-xl bg-zinc-900 p-4 ring-2 ring-emerald-500"
      aria-label="Mark position"
      onSubmit={(e) => {
        e.preventDefault()
        if (trimmed) onSave(trimmed)
      }}
    >
      <label className="block text-lg font-semibold text-zinc-100" htmlFor="aim-label">
        What changed at this position?
      </label>
      <Input id="aim-label" ref={ref} value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} placeholder="bracket, 30 cm higher" className="h-12 text-lg" onKeyDown={(e) => e.key === 'Escape' && onCancel()} />
      <p className="text-base text-zinc-200">
        Saves {summary.n} reading{summary.n === 1 ? '' : 's'} with both directions ({summary.answered} of {summary.sent} traces answered): median and peak margin each way.
      </p>
      {few && (
        <p role="alert" className="text-base font-medium text-amber-300">
          Fewer than {MIN_SAMPLES} readings with both directions: this position will be saved but not ranked. Cancel and let the loop run longer for a fair comparison.
        </p>
      )}
      <div className="flex gap-3">
        <Button type="submit" variant="primary" disabled={!trimmed} loading={saving} className="h-12 flex-1 text-base">
          Save position
        </Button>
        <Button onClick={onCancel} className="h-12 px-5 text-base">
          Cancel
        </Button>
      </div>
    </form>
  )
}

export function MarkButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <Gate perm="network:diagnose" mode="disable">
      <Button variant="secondary" icon={<Flag className="h-5 w-5" />} onClick={onClick} disabled={disabled} className="h-16 w-full text-xl" aria-keyshortcuts="m">
        Mark position<kbd className="ml-1 hidden rounded bg-zinc-700 px-2 py-0.5 font-mono text-sm sm:inline">m</kbd>
      </Button>
    </Gate>
  )
}

const dbText = (m: number | null) => (m === null ? 'none' : `${fmtMargin(m)} dB`)

const VERDICT_TEXT = {
  higher: 'above the best',
  lower: 'below the best',
  'within scatter': 'not told apart from the best (within scatter)',
  'too few samples': 'too few readings to compare with the best',
} as const

/** Marked positions, best first by the median margin of the weaker direction, with the readings behind each. */
export function PositionList({ ranking }: { ranking: Ranking }) {
  const { ranked, unranked, warning } = ranking
  if (ranked.length === 0 && unranked.length === 0) {
    return <p className="text-base text-zinc-300">No positions marked yet. Move the antenna, let a few readings come in, then mark the position.</p>
  }
  return (
    <div className="space-y-3">
      {warning && (
        <p role="alert" className="rounded-lg bg-amber-500/10 p-3 text-base font-medium text-amber-200 ring-1 ring-amber-500/40">
          {warning}
        </p>
      )}
      <ol className="space-y-2" aria-label="Marked positions, best first">
        {ranked.map((r, i) => (
          <li key={r.pos.id} className="rounded-lg bg-zinc-900 p-3 ring-1 ring-zinc-700" data-rank={i + 1}>
            <p className="text-xl font-semibold text-zinc-50">
              <span className="mr-2 rounded bg-zinc-700 px-2 py-0.5 text-lg">#{i + 1}</span>
              {r.pos.label}
              {i === 0 && <span className="ml-2 text-base font-bold text-emerald-300">BEST</span>}
            </p>
            <p className="mt-1 text-lg text-zinc-100">
              Weaker direction, median <b className="tabular-nums">{dbText(r.pos.medWeaker)}</b>
            </p>
            <p className="text-base text-zinc-200">
              Repeater hears it {dbText(r.pos.medRx)} (peak {dbText(r.pos.peakRx)}) · it hears repeater {dbText(r.pos.medTx)} (peak {dbText(r.pos.peakTx)})
            </p>
            <p className="text-base text-zinc-200">
              {r.pos.n} readings, {r.pos.answered} of {r.pos.sent} traces answered
              {r.verdict && r.diff !== null && (
                <>
                  {' · '}
                  <span className="font-medium">
                    {r.diff > 0 ? '+' : r.diff < 0 ? '−' : ''}
                    {Math.abs(r.diff).toFixed(1)} dB, {VERDICT_TEXT[r.verdict]}
                  </span>
                </>
              )}
            </p>
          </li>
        ))}
      </ol>
      {unranked.length > 0 && (
        <div>
          <h3 className="text-lg font-semibold text-zinc-100">Not ranked</h3>
          <ul className="space-y-2">
            {unranked.map((p) => (
              <li key={p.id} className="rounded-lg bg-zinc-900 p-3 text-base text-zinc-200 ring-1 ring-zinc-700">
                <b className="text-lg text-zinc-50">{p.label}</b>: {p.n} reading{p.n === 1 ? '' : 's'} with both directions, fewer than {MIN_SAMPLES}. Median weaker direction {dbText(p.medWeaker)}.
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
