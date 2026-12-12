// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ExternalLink, MapPin, Share2, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { api } from '../../api/client'
import { qk } from '../../api/queryKeys'
import type { Contact } from '../../api/types'
import { useCan } from '../../auth/AuthContext'
import { Gate } from '../../auth/Gate'
import { missingPermissionText } from '../../auth/permissions'
import { Button } from '../../components/Button'
import { Card } from '../../components/Card'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { CopyButton, KeyPrefix } from '../../components/CopyText'
import { ErrorBox } from '../../components/ErrorBox'
import { Switch, Textarea } from '../../components/Field'
import { KeyValueList } from '../../components/KeyValue'
import { HopPath } from '../../components/NodeName'
import { RelativeTime } from '../../components/RelativeTime'
import { RssiPill, SnrPill } from '../../components/SignalPill'
import { useToast } from '../../components/Toast'
import { absoluteTime, coord } from '../../lib/format'
import { typeLabel } from '../../lib/nodes'
import { decodeOutPath } from './nodeUtils'

function InfoCard({ contact: c }: { contact: Contact }) {
  const path = decodeOutPath(c)
  return (
    <Card title="Node">
      <KeyValueList
        items={[
          { k: 'Type', v: typeLabel(c.type) },
          { k: 'Public key', v: <KeyPrefix value={c.public_key} chars={24} /> },
          { k: 'First seen', v: <RelativeTime secs={c.first_seen} /> },
          { k: 'Last heard by my radio', v: <RelativeTime secs={c.last_seen} /> },
          { k: 'Last advert (node clock)', v: c.last_advert ? absoluteTime(c.last_advert * 1000) : '—' },
          { k: 'SNR at my radio', v: <SnrPill snr={c.last_snr} /> },
          { k: 'RSSI at my radio', v: <RssiPill rssi={c.last_rssi} /> },
          { k: 'Hops to my radio', v: c.last_hops ?? '—' },
          {
            k: 'Out path',
            v: path.known ? <HopPath hops={path.hops} empty="direct (0 hops)" /> : <span className="text-amber-300">unknown — flood</span>,
          },
          { k: "In my radio's contacts", v: c.on_radio ? 'yes' : 'no (HopLight only)' },
          { k: 'Flags', v: <span className="font-mono">0x{c.flags.toString(16).padStart(2, '0')}</span> },
          { k: 'Saved admin password', v: c.has_saved_password ? 'yes' : 'no', hidden: c.type !== 2 && c.type !== 3 },
        ]}
      />
    </Card>
  )
}

function LocationCard({ contact: c }: { contact: Contact }) {
  const has = c.lat !== null && c.lon !== null && !(c.lat === 0 && c.lon === 0)
  return (
    <Card title="Location">
      {has ? (
        <div className="space-y-3">
          <div className="flex items-center gap-2 font-mono text-sm text-zinc-200">
            <MapPin className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            {coord(c.lat)}, {coord(c.lon)}
          </div>
          <div className="flex flex-wrap gap-2">
            <Link to={`/map?focus=${c.public_key}`} className="inline-flex h-7 items-center gap-1 rounded-md bg-zinc-800 px-2.5 text-xs font-medium text-zinc-100 ring-1 ring-zinc-700 ring-inset hover:bg-zinc-700">
              <MapPin className="h-3.5 w-3.5" /> Show on map
            </Link>
            <a
              href={`https://www.openstreetmap.org/?mlat=${c.lat}&mlon=${c.lon}#map=14/${c.lat}/${c.lon}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-7 items-center gap-1 rounded-md bg-zinc-800 px-2.5 text-xs font-medium text-zinc-100 ring-1 ring-zinc-700 ring-inset hover:bg-zinc-700"
            >
              <ExternalLink className="h-3.5 w-3.5" /> OpenStreetMap
            </a>
            <CopyButton value={`${c.lat}, ${c.lon}`} label="Copy coordinates" />
          </div>
          <p className="text-xs text-zinc-400">Position as advertised by the node; it may be approximate or stale.</p>
        </div>
      ) : (
        <p className="text-sm text-zinc-400">This node does not advertise a location.</p>
      )}
    </Card>
  )
}

function MetaCard({ contact: c }: { contact: Contact }) {
  const can = useCan()
  const allowed = can('messages:send')
  const qc = useQueryClient()
  const toast = useToast()
  const [notes, setNotes] = useState(c.notes)
  const [baseNotes, setBaseNotes] = useState(c.notes)
  // Pick up notes changed elsewhere (another tab/user) unless the user is editing.
  if (c.notes !== baseNotes) {
    if (notes === baseNotes) setNotes(c.notes)
    setBaseNotes(c.notes)
  }
  const m = useMutation({
    mutationFn: (patch: { favorite?: boolean; blocked?: boolean; notes?: string }) => api.patchContact(c.public_key, patch),
    onSuccess: (nc) => {
      qc.setQueryData(qk.contact(nc.public_key), nc)
      void qc.invalidateQueries({ queryKey: qk.contactsAll })
    },
    onError: (e) => toast.error('Could not save', e),
  })
  const title = allowed ? undefined : missingPermissionText('messages:send')
  const notesBytes = new TextEncoder().encode(notes).length
  return (
    <Card title="Operator notes">
      <div className="space-y-3">
        <div className="flex flex-wrap gap-6">
          <label className="flex items-center gap-2 text-sm text-zinc-200">
            <Switch checked={c.favorite} onChange={(v) => m.mutate({ favorite: v })} label="Favourite" disabled={!allowed || m.isPending} title={title} />
            Favourite
          </label>
          <label className="flex items-center gap-2 text-sm text-zinc-200">
            <Switch checked={c.blocked} onChange={(v) => m.mutate({ blocked: v })} label="Blocked" disabled={!allowed || m.isPending} title={title} />
            Blocked
          </label>
        </div>
        <p className="text-xs text-zinc-400">Favourites are kept on the radio when the contact table is full. Blocked nodes are hidden from conversation lists.</p>
        <div>
          <label htmlFor="node-notes" className="mb-1 block text-xs font-medium text-zinc-300">
            Notes <span className="font-normal text-zinc-500">(stored in HopLight only, not on the mesh)</span>
          </label>
          <Textarea id="node-notes" value={notes} onChange={(e) => setNotes(e.target.value)} disabled={!allowed} title={title} rows={4} placeholder="Site, owner, antenna, known issues…" />
          <div className="mt-1 flex items-center justify-between">
            <span className={notesBytes > 4000 ? 'text-xs text-red-400' : 'text-xs text-zinc-500'}>{notesBytes}/4000 bytes</span>
            <Button size="sm" variant="primary" disabled={!allowed || notes === c.notes || notesBytes > 4000} loading={m.isPending && m.variables?.notes !== undefined} onClick={() => m.mutate({ notes })}>
              Save notes
            </Button>
          </div>
        </div>
      </div>
    </Card>
  )
}

function ShareCard({ contact: c }: { contact: Contact }) {
  const [want, setWant] = useState(false)
  const q = useQuery({ queryKey: qk.contactExport(c.public_key), queryFn: () => api.exportContact(c.public_key), enabled: want, staleTime: 60_000 })
  return (
    <Card title="Share contact">
      <div className="space-y-2">
        <p className="text-xs text-zinc-400">Export this node's signed advert as a meshcore:// contact card other companions can import.</p>
        {!want ? (
          <Button size="sm" icon={<Share2 className="h-3.5 w-3.5" />} onClick={() => setWant(true)}>
            Generate contact URI
          </Button>
        ) : q.isLoading ? (
          <p className="text-xs text-zinc-400">Exporting from the radio…</p>
        ) : q.error ? (
          <ErrorBox error={q.error} title="Export failed" />
        ) : q.data ? (
          <div className="space-y-2">
            <pre className="max-h-28 overflow-auto rounded-md border border-zinc-800 bg-zinc-950 p-2 font-mono text-[11px] break-all whitespace-pre-wrap text-zinc-300">{q.data.uri}</pre>
            <CopyButton value={q.data.uri} label="Copy URI" />
          </div>
        ) : null}
      </div>
    </Card>
  )
}

function DangerCard({ contact: c }: { contact: Contact }) {
  const [confirm, setConfirm] = useState(false)
  const qc = useQueryClient()
  const toast = useToast()
  const navigate = useNavigate()
  const del = useMutation({
    mutationFn: () => api.deleteContact(c.public_key),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: qk.contactsAll })
      toast.success('Contact removed', c.name)
      navigate('/nodes')
    },
    onError: (e) => toast.error('Could not remove contact', e),
  })
  return (
    <Card title="Remove contact">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-zinc-400">Removes the contact from the radio and HopLight. It reappears if its advert is heard again (unless manual add is enabled).</p>
        <Gate perm="radio:config" mode="disable">
          <Button size="sm" variant="danger" icon={<Trash2 className="h-3.5 w-3.5" />} onClick={() => setConfirm(true)}>
            Remove
          </Button>
        </Gate>
      </div>
      <ConfirmDialog
        open={confirm}
        title="Remove contact?"
        body={
          <>
            Remove <span className="font-medium text-zinc-100">{c.name || c.public_key.slice(0, 12)}</span> from the radio and the database? Message history is kept.
          </>
        }
        confirmLabel="Remove"
        danger
        busy={del.isPending}
        onCancel={() => setConfirm(false)}
        onConfirm={() => {
          setConfirm(false)
          del.mutate()
        }}
      />
    </Card>
  )
}

export function OverviewTab({ contact }: { contact: Contact }) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <InfoCard contact={contact} />
      <div className="space-y-4">
        <LocationCard contact={contact} />
        <MetaCard contact={contact} />
      </div>
      <ShareCard contact={contact} />
      <DangerCard contact={contact} />
    </div>
  )
}
