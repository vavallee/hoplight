// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { AlertTriangle, ArrowLeftRight } from 'lucide-react'
import type { Marker } from '../../../api/types'
import { Button } from '../../../components/Button'
import { Card } from '../../../components/Card'
import { Checkbox, Field, Input, Segmented, Select } from '../../../components/Field'
import { absoluteTime } from '../../../lib/format'
import { describeHours, type Win } from './compare'
import { fromLocalInput, KIND_STYLE, markerAt, markerTag, toLocalInput } from './markers'
import { windowProblem, type WindowSetup } from './windows'

const SPANS = [1, 3, 5, 7, 14]

export interface HoursWarning {
  /** Share of readings between 06:00 and 18:00 in each window. */
  mixA: number | null
  mixB: number | null
  /** The shares differ by more than 25 percentage points. */
  differs: boolean
  /** Hours of day both windows have readings in. */
  shared: Set<number>
}

function WindowInputs({ name, w, onChange }: { name: 'A' | 'B'; w: Win; onChange: (w: Win) => void }) {
  const problem = windowProblem(w, name)
  return (
    <fieldset className="min-w-0 space-y-2 rounded-md border border-zinc-800 p-3">
      <legend className="px-1 text-xs font-medium text-zinc-200">Window {name}{name === 'A' ? ' (before)' : ' (after)'}</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="From">
          {(id) => <Input id={id} type="datetime-local" value={toLocalInput(w.from)} onChange={(e) => { const t = fromLocalInput(e.target.value); if (t !== null) onChange({ ...w, from: t }) }} />}
        </Field>
        <Field label="To" error={problem ?? undefined}>
          {(id, desc) => <Input id={id} aria-describedby={desc} type="datetime-local" value={toLocalInput(w.to)} onChange={(e) => { const t = fromLocalInput(e.target.value); if (t !== null) onChange({ ...w, to: t }) }} />}
        </Field>
      </div>
    </fieldset>
  )
}

/**
 * Choose window A (before) and window B (after): around a marker with a span
 * each side, or two custom ranges. "Same hours of day only" restricts both to
 * the hours both have readings in. When the windows cover different hours of
 * day the bar says so and offers that restriction, because readings change
 * with the time of day whatever the antenna does.
 */
export function CompareBar({
  markers,
  setup,
  onChange,
  windows,
  warning,
}: {
  markers: Marker[]
  setup: WindowSetup
  onChange: (s: WindowSetup) => void
  windows: { a: Win; b: Win } | null
  warning: HoursWarning | null
}) {
  const sorted = [...markers].sort((x, y) => markerAt(y) - markerAt(x))
  const pct = (v: number | null) => (v === null ? 'no readings' : `${Math.round(v * 100)}%`)
  return (
    <Card
      title="Compare before and after"
      subtitle="Window A is the baseline, window B the change. Nothing here transmits"
      actions={<Segmented label="How to choose the windows" size="xs" value={setup.mode} onChange={(mode) => onChange({ ...setup, mode })} options={[{ value: 'marker', label: 'Around a marker' }, { value: 'custom', label: 'Custom ranges' }]} />}
    >
      <div className="space-y-3">
        {setup.mode === 'marker' ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Marker" hint={sorted.length === 0 ? 'Add a marker first, or use custom ranges' : 'A is the span before it, B the span after it'}>
              {(id, desc) => (
                <Select id={id} aria-describedby={desc} value={setup.markerId ?? ''} onChange={(e) => onChange({ ...setup, markerId: Number(e.target.value) })} disabled={sorted.length === 0}>
                  {sorted.length === 0 && <option value="">No markers</option>}
                  {sorted.map((m) => (
                    <option key={m.id} value={m.id}>
                      {markerTag(m)} {KIND_STYLE[m.kind].word}: {m.label} ({absoluteTime(markerAt(m))})
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field label="Span each side" hint="B stops at now if the marker is recent">
              {(id, desc) => (
                <Select id={id} aria-describedby={desc} value={setup.spanDays} onChange={(e) => onChange({ ...setup, spanDays: Number(e.target.value) })}>
                  {SPANS.map((d) => (
                    <option key={d} value={d}>
                      {d} day{d === 1 ? '' : 's'}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </div>
        ) : (
          <div className="grid gap-3 lg:grid-cols-2">
            <WindowInputs name="A" w={setup.a} onChange={(a) => onChange({ ...setup, a })} />
            <WindowInputs name="B" w={setup.b} onChange={(b) => onChange({ ...setup, b })} />
          </div>
        )}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Checkbox label="Same hours of day only" checked={setup.sameHours} onChange={(sameHours) => onChange({ ...setup, sameHours })} hint="Compare only the hours of day both windows have readings in" />
          {windows && (
            <Button
              size="xs"
              icon={<ArrowLeftRight className="h-3 w-3" />}
              onClick={() => onChange({ ...setup, mode: 'custom', a: windows.b, b: windows.a })}
              title="Swap: B becomes the baseline"
            >
              Swap A and B
            </Button>
          )}
        </div>
        {windows && (
          <p className="text-xs text-zinc-300">
            <span className="font-medium text-sky-300">A</span> {absoluteTime(windows.a.from)} to {absoluteTime(windows.a.to)}
            <span className="mx-2 text-zinc-600">|</span>
            <span className="font-medium text-amber-300">B</span> {absoluteTime(windows.b.from)} to {absoluteTime(windows.b.to)}
          </p>
        )}
        {warning?.differs && !setup.sameHours && (
          <div role="status" className="flex flex-wrap items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-100">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
            <div className="min-w-0 flex-1 space-y-1">
              <p className="font-medium">A and B cover different hours of day.</p>
              <p>
                {pct(warning.mixA)} of A's readings and {pct(warning.mixB)} of B's were taken between 06:00 and 18:00. Readings move with the time of day (receive levels fall in the local afternoon, for example), so a difference may come from the hours
                and not from the change.
              </p>
            </div>
            <Button size="xs" variant="primary" disabled={warning.shared.size === 0} onClick={() => onChange({ ...setup, sameHours: true })}>
              Compare the same hours
            </Button>
          </div>
        )}
        {setup.sameHours && warning && (
          <p role="status" className="text-xs text-zinc-300">
            Comparing only {describeHours(warning.shared)}: the hours of day both windows have readings in.
            {warning.shared.size === 0 && ' The windows have no hour in common, so nothing can be compared.'}
          </p>
        )}
      </div>
    </Card>
  )
}
