// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Play, X } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { api } from '../../api/client'
import { useContactIndex } from '../../api/hooks'
import { qk } from '../../api/queryKeys'
import type { LinkTestParams } from '../../api/types'
import { useCan } from '../../auth/AuthContext'
import { Gate } from '../../auth/Gate'
import { Button } from '../../components/Button'
import { Card } from '../../components/Card'
import { Checkbox, Field, Input } from '../../components/Field'
import { ErrorBox } from '../../components/ErrorBox'
import { NodeName } from '../../components/NodeName'
import { LoadingBlock } from '../../components/Spinner'
import { useToast } from '../../components/Toast'
import { duration } from '../../lib/format'
import { RelayCombobox } from './RelayCombobox'
import { useDiagPolicy } from './shared'

/** Rough duration of a link test: every transmitting step waits `spacing`
 * after the previous one; the discover wait runs between the CLI steps. */
export function estimateLinkTest(p: LinkTestParams): { tx: number; secs: number; worstSecs: number } {
  let tx = 0
  if (p.login) tx += 1
  if (!p.no_clock_sync) tx += 2
  tx += 1 // status before
  if (!p.skip_cli) tx += 6 // 5 CLI + neighbours after discovery
  const b = p.target ? p.traces_b : 0
  tx += p.traces_a + b + 1 // traces + status after
  const wait = p.skip_cli ? 0 : p.discover_wait_secs
  const secs = Math.max(0, tx - 1) * p.spacing_secs + wait
  // Trace A falls back 4 → 2 → 1 byte hashes when no attempt succeeds.
  const worstSecs = secs + 2 * p.traces_a * p.spacing_secs
  return { tx, secs, worstSecs }
}

function NumberField({ label, value, onChange, min, max, hint, disabled }: { label: string; value: number; onChange: (n: number) => void; min: number; max: number; hint?: string; disabled?: boolean }) {
  const bad = value < min || value > max || !Number.isFinite(value)
  return (
    <Field label={label} hint={bad ? undefined : hint} error={bad ? `Must be ${min}–${max}` : undefined}>
      {(id, d) => (
        <Input id={id} aria-describedby={d} type="number" inputMode="numeric" min={min} max={max} value={Number.isFinite(value) ? value : ''} disabled={disabled} onChange={(e) => onChange(e.target.valueAsNumber)} aria-invalid={bad} />
      )}
    </Field>
  )
}

export function LinkTestWizard() {
  const policy = useDiagPolicy()
  const idx = useContactIndex()
  const qc = useQueryClient()
  const nav = useNavigate()
  const toast = useToast()
  const [search] = useSearchParams()
  // Opened from a repeater's page: start with that repeater selected.
  const [repeater, setRepeater] = useState(() => {
    const k = (search.get('repeater') ?? '').toLowerCase()
    return /^[0-9a-f]{64}$/.test(k) ? k : ''
  })
  const [target, setTarget] = useState('')
  const [tracesA, setTracesA] = useState(3)
  const [tracesB, setTracesB] = useState(10)
  const [spacing, setSpacing] = useState<number | null>(null)
  const [wait, setWait] = useState(90)
  // Login, clock sync and CLI steps act as repeater admin; without that
  // permission the server accepts only status and trace steps.
  const admin = useCan()('repeater:admin')
  const [wantLogin, setLogin] = useState(true)
  const [wantClockSync, setClockSync] = useState(true)
  const [wantSkipCli, setSkipCli] = useState(false)
  const login = admin && wantLogin
  const clockSync = admin && wantClockSync
  const skipCli = !admin || wantSkipCli
  const adminHint = admin ? undefined : 'Needs the repeater:admin permission'

  const start = useMutation({
    mutationFn: (p: LinkTestParams) => api.startLinkTest(p),
    onSuccess: (r) => {
      toast.success('Link test started', `Run #${r.id}`)
      void qc.invalidateQueries({ queryKey: qk.diagRuns })
      void qc.invalidateQueries({ queryKey: qk.diagPolicy })
      nav(`/diagnostics/runs/${r.id}`)
    },
  })

  if (policy.isLoading) return <LoadingBlock />
  if (policy.isError || !policy.data) return <ErrorBox error={policy.error} title="Could not load the diagnostic policy" />
  const pol = policy.data
  const minSpacing = pol.min_spacing_secs
  const sp = spacing ?? Math.max(30, minSpacing)
  const repeaterContact = repeater ? idx.byKey.get(repeater) : undefined

  const params: LinkTestParams = {
    repeater,
    target: target.toLowerCase(),
    traces_a: tracesA,
    traces_b: target ? tracesB : 0,
    spacing_secs: sp,
    discover_wait_secs: wait,
    skip_cli: skipCli,
    no_clock_sync: !clockSync,
    login,
  }
  const est = estimateLinkTest(params)
  const targetValid = !target || (/^[0-9a-f]+$/i.test(target) && target.length >= 2 && target.length % 2 === 0)
  const errors: string[] = []
  if (!/^[0-9a-f]{64}$/.test(repeater)) errors.push('Pick the repeater under test (its full public key is required).')
  if (!targetValid) errors.push('Target must be a hex key or prefix (even length, at least 2 characters).')
  if (!(tracesA >= 1)) errors.push('Trace A needs at least 1 attempt.')
  if (target && !(tracesB >= 1)) errors.push('Trace B needs at least 1 attempt when a target is set.')
  if (tracesA + (target ? tracesB : 0) > pol.max_traces) errors.push(`Trace A + B may not exceed ${pol.max_traces}.`)
  if (!(sp >= minSpacing)) errors.push(`Spacing must be at least ${minSpacing}s.`)
  if (!skipCli && !(wait >= 10 && wait <= 600)) errors.push('Discover wait must be 10–600 s.')
  const busy = pol.running_id !== 0

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <Card title="Repeater link test" subtitle="Measures a repeater's links: status and neighbours before/after, traces to it (A) and through it to a neighbour (B).">
        <div className="space-y-5">
          <section aria-labelledby="lt-nodes" className="grid gap-4 md:grid-cols-2">
            <h3 id="lt-nodes" className="sr-only">
              Nodes
            </h3>
            <div className="space-y-1">
              <span className="block text-xs font-medium text-zinc-300">Repeater under test (yours)</span>
              {repeater ? (
                <div className="flex items-center justify-between gap-2 rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-sm">
                  <NodeName id={repeater} showPrefix />
                  <button type="button" onClick={() => setRepeater('')} aria-label="Clear repeater" className="rounded p-0.5 text-zinc-400 hover:text-zinc-100">
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <RelayCombobox label="Repeater under test" onPick={(p) => p.contact && setRepeater(p.contact.public_key)} />
              )}
              {repeaterContact && !repeaterContact.has_saved_password && login && (
                <p className="text-xs text-amber-400">No saved password for this repeater: the login step will fail and CLI steps will likely be rejected.</p>
              )}
            </div>
            <div className="space-y-1">
              <span className="block text-xs font-medium text-zinc-300">Target neighbour (optional, for trace B)</span>
              {target ? (
                <div className="flex items-center justify-between gap-2 rounded-md border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-sm">
                  <NodeName id={target} showPrefix />
                  <button type="button" onClick={() => setTarget('')} aria-label="Clear target" className="rounded p-0.5 text-zinc-400 hover:text-zinc-100">
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : (
                <RelayCombobox label="Target neighbour" allowRaw placeholder="Search, or type a hex prefix" onPick={(p) => setTarget(p.contact ? p.contact.public_key : (p.raw ?? ''))} />
              )}
              <p className="text-xs text-zinc-500">Without a target only trace A (companion → repeater → companion) runs.</p>
            </div>
          </section>

          <section aria-label="Traces and timing" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <NumberField label="Trace A attempts" value={tracesA} onChange={setTracesA} min={1} max={pol.max_traces} hint="companion → R → companion" />
            <NumberField label="Trace B attempts" value={tracesB} onChange={setTracesB} min={1} max={pol.max_traces} hint="R → target → R" disabled={!target} />
            <NumberField label="Spacing (s)" value={sp} onChange={(n) => setSpacing(n)} min={minSpacing} max={3600} hint={`Minimum ${minSpacing}s between transmissions`} />
            <NumberField label="Discover wait (s)" value={wait} onChange={setWait} min={10} max={600} hint="After discover.neighbors" disabled={skipCli} />
          </section>

          <section aria-label="Steps" className="grid gap-3 sm:grid-cols-3">
            <Checkbox label="Log in first" hint="Uses the saved repeater password" checked={login} onChange={setLogin} disabled={!admin} title={adminHint} />
            <Checkbox label="Sync repeater clock" hint="clock, clock sync" checked={clockSync} onChange={setClockSync} disabled={!admin} title={adminHint} />
            <Checkbox label="Skip CLI steps" hint="No neighbour discovery or radio settings" checked={skipCli} onChange={setSkipCli} disabled={!admin} title={adminHint} />
          </section>

          {errors.length > 0 && (
            <ul role="alert" className="list-inside list-disc space-y-0.5 text-xs text-amber-400">
              {errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          )}
          {start.isError && <ErrorBox error={start.error} title="Could not start the link test" />}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-800 pt-4">
            <p className="text-sm text-zinc-400">
              ≈ <span className="font-mono text-zinc-100">{duration(est.secs)}</span>, {est.tx} transmissions
              {est.worstSecs > est.secs && <span className="text-zinc-500"> (up to {duration(est.worstSecs)} if trace A falls back to shorter hashes)</span>}
            </p>
            <div className="flex items-center gap-3">
              {busy && (
                <span className="text-xs text-amber-400">
                  Run{' '}
                  <Link className="underline" to={`/diagnostics/runs/${pol.running_id}`}>
                    #{pol.running_id}
                  </Link>{' '}
                  is in progress
                </span>
              )}
              <Gate perm="network:diagnose" mode="disable">
                <Button variant="primary" icon={<Play className="h-4 w-4" />} disabled={errors.length > 0 || busy} loading={start.isPending} onClick={() => start.mutate(params)}>
                  Start link test
                </Button>
              </Gate>
            </div>
          </div>
        </div>
      </Card>

      <Card title="Policy">
        <dl className="space-y-3 text-sm">
          <div>
            <dt className="text-xs text-zinc-400">Minimum spacing between transmissions</dt>
            <dd className="font-mono text-zinc-100">{minSpacing}s</dd>
          </div>
          <div>
            <dt className="text-xs text-zinc-400">Trace budget per run</dt>
            <dd className="font-mono text-zinc-100">{pol.max_traces}</dd>
          </div>
          <div>
            <dt className="text-xs text-zinc-400">Remote CLI commands a run may send (allowlist)</dt>
            <dd className="mt-1 flex flex-wrap gap-1">
              {pol.allowed_cli.map((c) => (
                <code key={c} className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[11px] text-zinc-200">
                  {c}
                </code>
              ))}
            </dd>
          </div>
          <div className="text-xs text-zinc-500">
            Steps: login → clock sync → status → clock, get radio.rxgain, get tx, neighbors, discover.neighbors → wait → neighbors → trace A (4B, falling back to 2B/1B) → trace B →
            status.
          </div>
        </dl>
      </Card>
    </div>
  )
}
