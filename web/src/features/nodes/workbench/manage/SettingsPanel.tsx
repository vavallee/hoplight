// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, DownloadCloud, Power } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { api } from '../../../../api/client'
import { qk } from '../../../../api/queryKeys'
import type { Contact } from '../../../../api/types'
import { useCan } from '../../../../auth/AuthContext'
import { missingPermissionText } from '../../../../auth/permissions'
import { Badge } from '../../../../components/Badge'
import { Button } from '../../../../components/Button'
import { Card } from '../../../../components/Card'
import { ConfirmDialog } from '../../../../components/ConfirmDialog'
import { ErrorBox } from '../../../../components/ErrorBox'
import { Input, Select } from '../../../../components/Field'
import { RelativeTime } from '../../../../components/RelativeTime'
import { errorMessage } from '../../../../components/Toast'
import { requestKey } from '../useInFlight'
import { cliCall } from './cliSession'
import { loadSnapshot, saveSnapshot, type SettingsSnapshot } from './settingsCache'
import { GROUP_LABEL, REGION_COMMANDS, SETTINGS, buildPlan, diffSettings, parseRadio, parseRegions, readBack, settingById, type SettingDef, type SettingGroup, type SettingValues } from './settings'

const GROUPS: SettingGroup[] = ['identity', 'radio', 'forwarding', 'adverts', 'timing']

interface ApplyResult {
  id: string
  label: string
  command: string
  status: 'confirmed' | 'differs' | 'rejected' | 'noreply'
  detail: string
}

const STATUS_TEXT: Record<ApplyResult['status'], string> = { confirmed: 'Confirmed', differs: 'Differs', rejected: 'Rejected', noreply: 'No reply' }

function RadioInput({ id, value, onChange, disabled, invalid, describedBy }: { id: string; value: string; onChange: (v: string) => void; disabled: boolean; invalid: boolean; describedBy?: string }) {
  const p = parseRadio(value) ?? { freq: '', bw: '', sf: '', cr: '' }
  const set = (patch: Partial<typeof p>) => {
    const n = { ...p, ...patch }
    onChange(`${n.freq},${n.bw},${n.sf},${n.cr}`)
  }
  const cell = (k: 'freq' | 'bw' | 'sf' | 'cr', label: string, unit: string) => (
    <div className="min-w-0">
      <label htmlFor={`${id}-${k}`} className="mb-0.5 block text-[11px] text-zinc-400">
        {label} <span className="text-zinc-400">{unit}</span>
      </label>
      <Input id={`${id}-${k}`} inputMode="decimal" value={p[k]} onChange={(e) => set({ [k]: e.target.value })} disabled={disabled} aria-invalid={invalid} aria-describedby={describedBy} className="font-mono" />
    </div>
  )
  return (
    <div role="group" aria-labelledby={`${id}-label`} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {cell('freq', 'Frequency', 'MHz')}
      {cell('bw', 'Bandwidth', 'kHz')}
      {cell('sf', 'SF', '5-12')}
      {cell('cr', 'CR', '5-8')}
    </div>
  )
}

function Field({ def, value, original, onChange, disabled, note }: { def: SettingDef; value: string; original: string | undefined; onChange: (v: string) => void; disabled: boolean; note?: string }) {
  const id = useId()
  const read = original !== undefined
  const changed = read && value !== original && diffSettings({ [def.id]: original }, { [def.id]: value }).length > 0
  const error = changed ? def.validate(value) : null
  const describedBy = `${id}-help${error ? ` ${id}-err` : ''}`
  return (
    <div className={`min-w-0 rounded-md border px-3 py-2 ${changed ? 'border-amber-500/70 bg-amber-500/5' : 'border-zinc-800'} ${def.kind === 'radio' ? 'sm:col-span-2' : ''}`} data-setting={def.id} data-changed={changed ? 'true' : undefined}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <label id={`${id}-label`} htmlFor={def.kind === 'radio' ? undefined : id} className="text-xs font-medium text-zinc-200">
          {def.label}
          {def.unit && <span className="font-normal text-zinc-400"> ({def.unit})</span>}
        </label>
        {changed && <span className="text-[11px] font-semibold text-amber-300">changed from {original}</span>}
      </div>
      <div className="mt-1">
        {def.kind === 'radio' ? (
          <RadioInput id={id} value={value} onChange={onChange} disabled={disabled || !read} invalid={!!error} describedBy={describedBy} />
        ) : def.kind === 'onoff' ? (
          <Select id={id} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled || !read} aria-describedby={describedBy}>
            <option value="" disabled>
              not read
            </option>
            <option value="on">on</option>
            <option value="off">off</option>
          </Select>
        ) : (
          <Input id={id} value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled || !read} inputMode={def.kind === 'number' ? 'decimal' : 'text'} aria-invalid={!!error} aria-describedby={describedBy} className={def.kind === 'number' ? 'font-mono' : undefined} placeholder={read ? undefined : 'not read'} />
        )}
      </div>
      {error && (
        <p id={`${id}-err`} className="mt-1 text-xs text-red-300" role="alert">
          {error}
        </p>
      )}
      <p id={`${id}-help`} className="mt-1 text-[11px] text-zinc-400">
        {note ?? def.help}
      </p>
    </div>
  )
}

export function SettingsPanel({ contact }: { contact: Contact }) {
  const key = contact.public_key
  const can = useCan()
  const allowed = can('repeater:admin')
  const qc = useQueryClient()
  const deny = allowed ? undefined : missingPermissionText('repeater:admin')
  const [snap, setSnap] = useState<SettingsSnapshot | null>(() => loadSnapshot(key))
  const [edits, setEdits] = useState<SettingValues>(() => ({ ...(loadSnapshot(key)?.values ?? {}) }))
  const [progress, setProgress] = useState<{ done: number; total: number; command: string } | null>(null)
  const [phase, setPhase] = useState('')
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [reviewing, setReviewing] = useState(false)
  const [typed, setTyped] = useState('')
  const [results, setResults] = useState<ApplyResult[] | null>(null)
  const [rebootAsk, setRebootAsk] = useState(false)
  const [rebootSent, setRebootSent] = useState(false)
  const cancel = useRef(false)
  const typedId = useId()

  const save = (next: SettingsSnapshot) => {
    setSnap(next)
    saveSnapshot(key, next)
  }

  const read = useMutation({
    mutationKey: requestKey(key, 'settings read'),
    mutationFn: async () => {
      cancel.current = false
      const values: SettingValues = {}
      const nn: Record<string, string> = {}
      let regions: SettingsSnapshot['regions'] = null
      const total = SETTINGS.length + 2
      const partial = () => save({ at: Date.now(), values: { ...(snap?.values ?? {}), ...values }, regions: regions ?? snap?.regions ?? null })
      try {
        for (const [i, d] of SETTINGS.entries()) {
          if (cancel.current) break
          setProgress({ done: i, total, command: d.getCommand })
          const reply = await cliCall(contact, d.getCommand, setPhase)
          const v = d.parse(reply)
          if (v === null) nn[d.id] = `This repeater did not report it (“${reply.trim().slice(0, 60)}”).`
          else values[d.id] = v
        }
        if (!cancel.current) {
          const got: { allowed: string[]; denied: string[] } = { allowed: [], denied: [] }
          let ok = true
          for (const [j, which] of (['allowed', 'denied'] as const).entries()) {
            setProgress({ done: SETTINGS.length + j, total, command: REGION_COMMANDS[which] })
            const list = parseRegions(await cliCall(contact, REGION_COMMANDS[which], setPhase))
            if (list === null) ok = false
            else got[which] = list
          }
          regions = ok ? got : null
        }
      } catch (e) {
        if (Object.keys(values).length) partial()
        throw e
      } finally {
        setNotes(nn)
        setProgress(null)
        setPhase('')
      }
      partial()
      setEdits((prev) => ({ ...prev, ...values }))
    },
  })

  const current = snap?.values ?? {}
  const changes = diffSettings(current, edits)
  const invalid = changes.filter((c) => settingById(c.id)?.validate(edits[c.id] ?? '') !== null)
  const plan = buildPlan(changes)
  const typedOk = plan.confirmText === null || typed.trim().toLowerCase() === plan.confirmText

  const apply = useMutation({
    mutationKey: requestKey(key, 'settings apply'),
    mutationFn: async () => {
      const out: ApplyResult[] = []
      const nextValues = { ...current }
      for (const [i, c] of plan.changes.entries()) {
        const d = settingById(c.id)!
        setProgress({ done: i, total: plan.changes.length, command: c.command })
        let setReply: string
        try {
          setReply = await cliCall(contact, c.command, setPhase)
        } catch (e) {
          out.push({ id: c.id, label: c.label, command: c.command, status: 'noreply', detail: errorMessage(e) })
          break
        }
        if (!/^OK/i.test(setReply.trim())) {
          out.push({ id: c.id, label: c.label, command: c.command, status: 'rejected', detail: `Repeater replied: ${setReply.trim()}` })
          break
        }
        try {
          const rb = readBack(d, c.to, await cliCall(contact, d.getCommand, setPhase))
          if (rb.reported !== null) nextValues[c.id] = rb.reported
          out.push({
            id: c.id,
            label: c.label,
            command: c.command,
            status: rb.ok ? 'confirmed' : 'differs',
            detail: rb.ok ? `Read back ${rb.reported}.${c.risk === 'radio' ? ' Takes effect at the next reboot.' : ''}` : rb.reported === null ? 'The repeater accepted it but the read-back gave no value.' : `The repeater reports ${rb.reported}.`,
          })
        } catch (e) {
          out.push({ id: c.id, label: c.label, command: c.command, status: 'noreply', detail: `Accepted (${setReply.trim()}), then no read-back: ${errorMessage(e)}` })
          break
        }
      }
      save({ at: Date.now(), values: nextValues, regions: snap?.regions ?? null })
      setEdits((prev) => ({ ...prev, ...nextValues }))
      const done = out.filter((r) => r.status === 'confirmed' || r.status === 'differs')
      if (done.length && can('network:diagnose')) {
        try {
          await api.createMarker(key, { kind: 'config', label: `Settings: ${done.map((r) => r.command.replace(/^set /, '')).join('; ')}`.slice(0, 80), note: done.map((r) => r.command).join('\n') })
          void qc.invalidateQueries({ queryKey: qk.contactMarkers(key) })
        } catch {
          // the settings are changed either way; the marker is a convenience
        }
      }
      return out
    },
    onSuccess: (r) => {
      setResults(r)
      setReviewing(false)
      setTyped('')
    },
    onSettled: () => {
      setProgress(null)
      setPhase('')
    },
  })

  const reboot = useMutation({
    mutationKey: requestKey(key, 'reboot'),
    mutationFn: async () => {
      try {
        await cliCall(contact, 'reboot', setPhase)
      } catch {
        // the firmware does not answer a reboot; no reply is the expected outcome
      }
    },
    onSuccess: () => setRebootSent(true),
  })

  const busy = read.isPending || apply.isPending || reboot.isPending
  const anyRadioChange = results?.some((r) => r.id === 'radio' && (r.status === 'confirmed' || r.status === 'differs'))

  return (
    <Card
      title="Settings"
      subtitle={
        snap ? (
          <>
            Read <RelativeTime ms={snap.at} /> from the repeater
          </>
        ) : (
          'Read them from the repeater, change what you need, review the difference, apply'
        )
      }
      actions={
        <>
          {read.isPending && (
            <Button size="sm" variant="ghost" onClick={() => (cancel.current = true)}>
              Stop
            </Button>
          )}
          <Button size="sm" variant={snap ? 'secondary' : 'primary'} icon={<DownloadCloud className="h-3.5 w-3.5" />} loading={read.isPending} disabled={!allowed || busy} title={deny} onClick={() => read.mutate()}>
            {snap ? 'Read again' : 'Read from repeater'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {(read.isPending || apply.isPending) && progress && (
          <div role="status" className="rounded-md border border-zinc-700 bg-zinc-950 px-3 py-2 text-xs text-zinc-200">
            <div>
              {read.isPending ? 'Reading' : 'Applying'} {Math.min(progress.done + 1, progress.total)} of {progress.total}: <span className="font-mono">{progress.command}</span>
              {phase && <span className="text-zinc-400">{` (${phase})`}</span>}
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded bg-zinc-800" role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}>
              <div className="h-full bg-emerald-500" style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }} />
            </div>
            <div className="mt-1 text-zinc-400">One command at a time; each waits for its transmit slot (see the pace in the header).</div>
          </div>
        )}
        <ErrorBox error={read.error} title="Could not read all settings" />
        <ErrorBox error={apply.error} title="Apply failed" />
        {!snap && !read.isPending && <p className="text-sm text-zinc-300">Nothing read yet. Reading sends {SETTINGS.length + 2} short commands, one at a time, and needs the same permission as the console. The server allows each user 20 transmissions a minute; past that the read waits.</p>}
        {snap && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              if (changes.length && invalid.length === 0) {
                setResults(null)
                setReviewing(true)
              }
            }}
          >
            {GROUPS.map((g) => {
              const defs = SETTINGS.filter((s) => s.group === g)
              return (
                <fieldset key={g} className="min-w-0">
                  <legend className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-zinc-400">{GROUP_LABEL[g]}</legend>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {defs.map((d) => (
                      <Field key={d.id} def={d} value={edits[d.id] ?? ''} original={current[d.id]} onChange={(v) => setEdits((p) => ({ ...p, [d.id]: v }))} disabled={!allowed || busy} note={notes[d.id]} />
                    ))}
                  </div>
                </fieldset>
              )
            })}
            {snap.regions && (
              <div className="text-xs text-zinc-300">
                <span className="font-semibold uppercase tracking-wide text-zinc-400">Regions</span> (read only)
                <p className="mt-0.5">
                  Flood allowed: <span className="font-mono">{snap.regions.allowed.join(', ') || 'none'}</span>
                </p>
                <p>
                  Flood denied: <span className="font-mono">{snap.regions.denied.join(', ') || 'none'}</span>
                </p>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-800 pt-3">
              <p className="text-xs text-zinc-300" role="status">
                {changes.length === 0 ? 'No changes.' : `${changes.length} change${changes.length === 1 ? '' : 's'}${invalid.length ? `, ${invalid.length} with an error to fix` : ''}.`}
              </p>
              <div className="flex gap-2">
                <Button size="sm" variant="ghost" disabled={changes.length === 0 || busy} onClick={() => setEdits({ ...current })}>
                  Discard changes
                </Button>
                <Button type="submit" size="sm" variant="primary" disabled={!allowed || changes.length === 0 || invalid.length > 0 || busy} title={deny}>
                  Review changes
                </Button>
              </div>
            </div>
          </form>
        )}

        {reviewing && plan.changes.length > 0 && (
          <section aria-label="Review changes" className="space-y-3 rounded-md border border-zinc-600 bg-zinc-950 p-3">
            <h3 className="text-sm font-semibold text-zinc-100">Review before applying</h3>
            <ul className="space-y-2">
              {plan.changes.map((c) => (
                <li key={c.id} className="min-w-0 text-xs">
                  <div className="text-zinc-300">{c.label}</div>
                  <pre className="overflow-x-auto font-mono leading-5 whitespace-pre-wrap break-words">
                    <span className="text-red-300" aria-label="old value">{`- ${c.from}`}</span>
                    {'\n'}
                    <span className="text-emerald-300" aria-label="new value">{`+ ${c.to}`}</span>
                  </pre>
                </li>
              ))}
            </ul>
            <div>
              <div className="text-xs font-medium text-zinc-300">Commands sent, one at a time, each read back:</div>
              <ul className="mt-1 font-mono text-xs text-zinc-100">
                {plan.commands.map((c) => (
                  <li key={c} className="break-words">
                    {c}
                  </li>
                ))}
              </ul>
            </div>
            {plan.warnings.map((w) => (
              <div key={w.id} role="alert" className="flex gap-2 rounded-md border border-amber-500/60 bg-amber-500/10 p-2 text-xs text-amber-100">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <div>
                  <strong>Can cut the repeater off.</strong> {w.text}
                </div>
              </div>
            ))}
            {plan.confirmText && (
              <div>
                <label htmlFor={typedId} className="mb-1 block text-xs text-zinc-300">
                  Type <span className="font-mono text-zinc-100">{plan.confirmText}</span> to confirm
                </label>
                <Input id={typedId} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" className="max-w-56" />
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <Button variant="danger" size="sm" disabled={!typedOk || apply.isPending} loading={apply.isPending} onClick={() => apply.mutate()}>
                Apply {plan.changes.length} change{plan.changes.length === 1 ? '' : 's'}
              </Button>
              <Button size="sm" variant="ghost" disabled={apply.isPending} onClick={() => setReviewing(false)}>
                Back to the form
              </Button>
            </div>
          </section>
        )}

        {results && (
          <section aria-label="Apply result" className="space-y-2 rounded-md border border-zinc-700 p-3">
            <h3 className="text-sm font-semibold text-zinc-100">Result</h3>
            <ul className="space-y-1.5">
              {results.map((r) => (
                <li key={r.id} className="flex flex-wrap items-baseline gap-x-2 text-xs">
                  <Badge tone={r.status === 'confirmed' ? 'emerald' : r.status === 'differs' ? 'amber' : 'red'}>{STATUS_TEXT[r.status]}</Badge>
                  <span className="font-mono text-zinc-100">{r.command}</span>
                  <span className="min-w-0 text-zinc-300">{r.detail}</span>
                </li>
              ))}
            </ul>
            {anyRadioChange && !rebootSent && (
              <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-300">
                <span>The new radio parameters apply at the next reboot.</span>
                <Button size="sm" variant="danger" icon={<Power className="h-3.5 w-3.5" />} disabled={busy} onClick={() => setRebootAsk(true)}>
                  Reboot repeater…
                </Button>
              </div>
            )}
            {rebootSent && <p className="text-xs text-zinc-300">Reboot sent. The repeater is off the mesh for a short while; read the settings again afterwards.</p>}
          </section>
        )}
      </div>
      <ConfirmDialog
        open={rebootAsk}
        title="Reboot the repeater?"
        body="It restarts with the new radio parameters. If its neighbours and my radio do not use the same ones, it will not be reachable afterwards."
        confirmLabel="Reboot"
        danger
        typeToConfirm="reboot"
        onCancel={() => setRebootAsk(false)}
        onConfirm={() => {
          setRebootAsk(false)
          reboot.mutate()
        }}
      />
    </Card>
  )
}
