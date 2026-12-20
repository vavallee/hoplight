// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { RotateCcw } from 'lucide-react'
import { useState } from 'react'
import { Button } from '../../../../components/Button'
import { Segmented } from '../../../../components/Field'
import { fromLocalInput, toLocalInput } from '../markers'
import { PRESETS, type PageRange, type PresetId } from './range'

type Choice = PresetId | 'custom'

export interface RangeBarProps {
  range: PageRange
  isDefault: boolean
  label: string
  onPreset: (id: PresetId) => void
  onCustom: (from: number, to: number) => void
  onReset: () => void
}

const inputCls =
  'min-h-11 rounded-md border border-zinc-600 bg-zinc-950 px-2 text-xs text-zinc-100 focus-visible:outline-2 focus-visible:outline-emerald-500 sm:min-h-8'

/**
 * The page's one time range: presets, a custom from and to, and a reset. The
 * charts, lanes, drawer and heatmaps below all follow it; a drag across any
 * time chart sets it too.
 */
export function RangeBar({ range, isDefault, label, onPreset, onCustom, onReset }: RangeBarProps) {
  const [editing, setEditing] = useState(false)
  const showCustom = editing || range.custom
  const value: Choice = range.preset ?? 'custom'
  const [draft, setDraft] = useState<{ from: string; to: string } | null>(null)
  const fromText = draft?.from ?? toLocalInput(range.from)
  const toText = draft?.to ?? toLocalInput(range.to)
  const commit = (d: { from: string; to: string }) => {
    const a = fromLocalInput(d.from)
    const b = fromLocalInput(d.to)
    if (a !== null && b !== null && b > a) {
      onCustom(a, b)
      setDraft(null)
    } else setDraft(d)
  }
  return (
    <div role="group" aria-label="Time range for the whole page" className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <span className="text-xs font-medium text-zinc-300">Time range</span>
      <Segmented<Choice>
        label="Range"
        size="sm"
        value={value}
        onChange={(v) => {
          if (v === 'custom') setEditing(true)
          else {
            setEditing(false)
            setDraft(null)
            onPreset(v)
          }
        }}
        options={[...PRESETS.map((p) => ({ value: p.id as Choice, label: p.label })), { value: 'custom' as Choice, label: 'Custom' }]}
      />
      <span className="text-xs text-zinc-300" aria-live="polite">
        {label}
      </span>
      <Button size="sm" variant="ghost" icon={<RotateCcw className="h-3.5 w-3.5" />} disabled={isDefault} onClick={() => { setEditing(false); setDraft(null); onReset() }} title={isDefault ? 'Already showing the last 7 days' : 'Back to the last 7 days'}>
        Reset range
      </Button>
      {showCustom && (
        <div className="flex w-full flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-zinc-300">
            From
            <input type="datetime-local" className={inputCls} value={fromText} max={toText} onChange={(e) => commit({ from: e.target.value, to: toText })} />
          </label>
          <label className="flex items-center gap-1.5 text-xs text-zinc-300">
            To
            <input type="datetime-local" className={inputCls} value={toText} min={fromText} onChange={(e) => commit({ from: fromText, to: e.target.value })} />
          </label>
          {draft && <span role="alert" className="text-xs text-red-300">The end must be after the start.</span>}
        </div>
      )}
      <p className="w-full text-[11px] text-zinc-400">Every chart on this page follows this range. Drag across any time chart to set it from the chart.</p>
    </div>
  )
}
