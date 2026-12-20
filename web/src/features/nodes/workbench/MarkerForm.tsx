// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { Flag } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Marker, MarkerKind } from '../../../api/types'
import { Gate } from '../../../auth/Gate'
import { Button } from '../../../components/Button'
import { Field, Input, Select, Textarea } from '../../../components/Field'
import { Modal } from '../../../components/Modal'
import { useMarkerActions } from './markerHooks'
import { fromLocalInput, KIND_STYLE, MARKER_KINDS, toLocalInput, validateMarkerForm } from './markers'

export interface MarkerFormDefaults {
  kind?: MarkerKind
  label?: string
  note?: string
  /** Time in Unix ms; default now. */
  at?: number
}

/**
 * Create a marker, or edit `marker` when given. `readings` is stored with a
 * new marker unchanged (the aiming view passes a snapshot of its figures).
 */
export function MarkerForm({
  contactKey,
  open,
  onClose,
  marker,
  defaults,
  readings,
}: {
  contactKey: string
  open: boolean
  onClose: () => void
  marker?: Marker
  defaults?: MarkerFormDefaults
  readings?: Record<string, unknown>
}) {
  const { create, patch } = useMarkerActions(contactKey)
  const [label, setLabel] = useState('')
  const [kind, setKind] = useState<MarkerKind>('antenna')
  const [note, setNote] = useState('')
  const [at, setAt] = useState('')
  const [tried, setTried] = useState(false)
  // Reset the fields each time the dialog opens.
  useEffect(() => {
    if (!open) return
    setLabel(marker?.label ?? defaults?.label ?? '')
    setKind(marker?.kind ?? defaults?.kind ?? 'antenna')
    setNote(marker?.note ?? defaults?.note ?? '')
    setAt(toLocalInput(marker ? Date.parse(marker.at) : (defaults?.at ?? Date.now())))
    setTried(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, marker?.id])
  const errs = validateMarkerForm({ label, note, at })
  const busy = create.isPending || patch.isPending
  const submit = async () => {
    setTried(true)
    if (Object.keys(errs).length) return
    const when = new Date(fromLocalInput(at) as number).toISOString()
    try {
      if (marker) await patch.mutateAsync({ id: marker.id, label: label.trim(), kind, note, at: when })
      else await create.mutateAsync({ label: label.trim(), kind, note, at: when, ...(readings ? { readings } : {}) })
      onClose()
    } catch {
      // The hook already showed the error; keep the form open.
    }
  }
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={marker ? 'Edit marker' : 'Mark an event'}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={busy} onClick={submit}>
            {marker ? 'Save' : 'Add marker'}
          </Button>
        </>
      }
    >
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <Field label="What happened" error={tried ? errs.label : undefined} hint="For example: antenna moved 3 m higher">
          {(id, desc) => <Input id={id} aria-describedby={desc} value={label} maxLength={200} data-autofocus onChange={(e) => setLabel(e.target.value)} />}
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Kind" hint={KIND_STYLE[kind].hint}>
            {(id, desc) => (
              <Select id={id} aria-describedby={desc} value={kind} onChange={(e) => setKind(e.target.value as MarkerKind)}>
                {MARKER_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {KIND_STYLE[k].word}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="When" error={tried ? errs.at : undefined}>
            {(id, desc) => <Input id={id} aria-describedby={desc} type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />}
          </Field>
        </div>
        <Field label="Note (optional)" error={tried ? errs.note : undefined}>
          {(id, desc) => <Textarea id={id} aria-describedby={desc} value={note} rows={3} onChange={(e) => setNote(e.target.value)} />}
        </Field>
        {readings && !marker && <p className="text-xs text-zinc-400">The readings on screen are stored with this marker.</p>}
        <button type="submit" className="sr-only" tabIndex={-1}>
          Save
        </button>
      </form>
    </Modal>
  )
}

/** "Mark event" button: opens the marker form at the current time. Disabled with a reason without permission. */
export function MarkEventButton({ contactKey, defaults, readings, label = 'Mark event', size = 'sm' }: { contactKey: string; defaults?: MarkerFormDefaults; readings?: Record<string, unknown>; label?: string; size?: 'xs' | 'sm' | 'md' }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Gate perm="network:diagnose" mode="disable">
        <Button size={size} icon={<Flag className="h-3.5 w-3.5" />} onClick={() => setOpen(true)}>
          {label}
        </Button>
      </Gate>
      <MarkerForm contactKey={contactKey} open={open} onClose={() => setOpen(false)} defaults={defaults} readings={readings} />
    </>
  )
}
