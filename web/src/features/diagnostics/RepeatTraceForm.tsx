// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Play } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { api } from '../../api/client'
import { qk } from '../../api/queryKeys'
import { Gate } from '../../auth/Gate'
import { Button } from '../../components/Button'
import { Card } from '../../components/Card'
import { Field, Input } from '../../components/Field'
import { ErrorBox } from '../../components/ErrorBox'
import { LoadingBlock } from '../../components/Spinner'
import { useToast } from '../../components/Toast'
import { duration } from '../../lib/format'
import { HopBuilder } from './HopBuilder'
import { truncateHops, useDiagPolicy, validateHops, type HashSize } from './shared'

export function RepeatTraceForm() {
  const policy = useDiagPolicy()
  const qc = useQueryClient()
  const nav = useNavigate()
  const toast = useToast()
  const [hops, setHops] = useState<string[]>([])
  const [hashSize, setHashSize] = useState<HashSize>(1)
  const [count, setCount] = useState(5)
  const [spacing, setSpacing] = useState<number | null>(null)

  const start = useMutation({
    mutationFn: () => api.startRepeatTrace({ hops: truncateHops(hops, hashSize), hash_size: hashSize, count, spacing_secs: spacing ?? undefined }),
    onSuccess: (r) => {
      toast.success('Repeated trace started', `Run #${r.id}`)
      void qc.invalidateQueries({ queryKey: qk.diagRuns })
      void qc.invalidateQueries({ queryKey: qk.diagPolicy })
      nav(`/diagnostics/runs/${r.id}`)
    },
  })

  if (policy.isLoading) return <LoadingBlock />
  if (!policy.data) return <ErrorBox error={policy.error} title="Could not load the diagnostic policy" />
  const pol = policy.data
  const sp = spacing ?? Math.max(pol.min_spacing_secs, 10)
  const errors: string[] = []
  const hopErr = validateHops(hops, hashSize)
  if (hopErr) errors.push(hopErr)
  if (!(count >= 1 && count <= pol.max_traces)) errors.push(`Count must be 1–${pol.max_traces}.`)
  if (!(sp >= pol.min_spacing_secs)) errors.push(`Spacing must be at least ${pol.min_spacing_secs}s.`)
  const busy = pol.running_id !== 0

  return (
    <Card title="Repeated trace" subtitle="Runs the same trace several times, spaced out, and summarises per-hop SNR (median, min, max) and RTT.">
      <div className="space-y-4">
        <HopBuilder hops={hops} onChange={setHops} hashSize={hashSize} onHashSize={setHashSize} />
        <div className="grid max-w-lg gap-4 sm:grid-cols-2">
          <Field label="Count" hint={`1–${pol.max_traces}`}>
            {(id, d) => <Input id={id} aria-describedby={d} type="number" min={1} max={pol.max_traces} value={Number.isFinite(count) ? count : ''} onChange={(e) => setCount(e.target.valueAsNumber)} />}
          </Field>
          <Field label="Spacing (s)" hint={`Minimum ${pol.min_spacing_secs}s`}>
            {(id, d) => <Input id={id} aria-describedby={d} type="number" min={pol.min_spacing_secs} value={Number.isFinite(sp) ? sp : ''} onChange={(e) => setSpacing(e.target.valueAsNumber)} />}
          </Field>
        </div>
        {hops.length > 0 && errors.length > 0 && (
          <ul role="alert" className="list-inside list-disc text-xs text-amber-400">
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        )}
        {start.isError && <ErrorBox error={start.error} title="Could not start the run" />}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-800 pt-4">
          <p className="text-sm text-zinc-400">
            ≈ <span className="font-mono text-zinc-100">{duration(Math.max(0, count - 1) * (Number.isFinite(sp) ? sp : 0))}</span>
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
              <Button variant="primary" icon={<Play className="h-4 w-4" />} disabled={errors.length > 0 || busy} loading={start.isPending} onClick={() => start.mutate()}>
                Start
              </Button>
            </Gate>
          </div>
        </div>
      </div>
    </Card>
  )
}
