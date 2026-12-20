// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { Pencil, Trash2 } from 'lucide-react'
import { useState } from 'react'
import type { Marker } from '../../../api/types'
import { Gate } from '../../../auth/Gate'
import { Card } from '../../../components/Card'
import { ConfirmDialog } from '../../../components/ConfirmDialog'
import { EmptyState } from '../../../components/EmptyState'
import { ErrorBox } from '../../../components/ErrorBox'
import { IconButton } from '../../../components/Button'
import { absoluteTime } from '../../../lib/format'
import { useMarkerActions, useMarkers } from './markerHooks'
import { MarkEventButton, MarkerForm } from './MarkerForm'
import { KIND_STYLE, markerAt, markerTag } from './markers'
import { MarkerLegend } from './MarkerLines'

/** Event markers of one repeater: list, create, edit, delete. The charts draw the same markers as lines. */
export function MarkerBar({ contactKey, onPick }: { contactKey: string; onPick?: (m: Marker) => void }) {
  const q = useMarkers(contactKey)
  const { remove } = useMarkerActions(contactKey)
  const [editing, setEditing] = useState<Marker | null>(null)
  const [deleting, setDeleting] = useState<Marker | null>(null)
  const list = [...(q.data ?? [])].sort((a, b) => markerAt(b) - markerAt(a))
  return (
    <Card title="Event markers" subtitle="What you changed and when. Drawn as labelled lines on every time chart on this page" actions={<MarkEventButton contactKey={contactKey} />}>
      <ErrorBox error={q.error} title="Could not load markers" />
      {q.isLoading ? (
        <p className="text-xs text-zinc-400">Loading markers…</p>
      ) : list.length === 0 ? (
        <EmptyState title="No markers yet" hint="Add one when you move the antenna or change power, then compare before and after below." />
      ) : (
        <>
          <ul className="divide-y divide-zinc-800" aria-label="Markers, newest first">
            {list.map((m) => (
              <li key={m.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2 first:pt-0 last:pb-0">
                <span className="mt-0.5 rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-xs font-semibold text-zinc-100" title={KIND_STYLE[m.kind].hint}>
                  {markerTag(m)}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-zinc-100">
                    {m.label} <span className="text-xs text-zinc-400">({KIND_STYLE[m.kind].word})</span>
                  </p>
                  <p className="text-xs text-zinc-400">{absoluteTime(markerAt(m))}</p>
                  {m.note && <p className="mt-0.5 text-xs whitespace-pre-line text-zinc-300">{m.note}</p>}
                  {m.readings && Object.keys(m.readings).length > 0 && (
                    <p className="mt-0.5 font-mono text-[11px] text-zinc-400">
                      {Object.entries(m.readings)
                        .map(([k, v]) => `${k} ${String(v)}`)
                        .join(' · ')}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  {onPick && (
                    <button type="button" onClick={() => onPick(m)} className="rounded px-2 py-1 text-xs text-emerald-400 hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-emerald-500">
                      Compare around {markerTag(m)}
                    </button>
                  )}
                  <Gate perm="network:diagnose" mode="hide">
                    <IconButton label={`Edit marker ${markerTag(m)}`} onClick={() => setEditing(m)}>
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </IconButton>
                    <IconButton label={`Delete marker ${markerTag(m)}`} onClick={() => setDeleting(m)}>
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </IconButton>
                  </Gate>
                </div>
              </li>
            ))}
          </ul>
          <MarkerLegend markers={list} className="mt-3 border-t border-zinc-800 pt-2" />
        </>
      )}
      <MarkerForm contactKey={contactKey} open={editing !== null} onClose={() => setEditing(null)} marker={editing ?? undefined} />
      <ConfirmDialog
        open={deleting !== null}
        title="Delete this marker?"
        body={deleting ? `${markerTag(deleting)}: ${deleting.label}. The charts will no longer show it.` : ''}
        confirmLabel="Delete"
        danger
        busy={remove.isPending}
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          if (deleting) remove.mutate(deleting.id, { onSettled: () => setDeleting(null) })
        }}
      />
    </Card>
  )
}
