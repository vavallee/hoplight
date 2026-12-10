// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Route, RotateCcw, Save, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { api } from '../../api/client'
import { useAllContacts } from '../../api/hooks'
import { qk } from '../../api/queryKeys'
import type { Contact, PathResult } from '../../api/types'
import { Gate } from '../../auth/Gate'
import { Button } from '../../components/Button'
import { Card } from '../../components/Card'
import { ConfirmDialog } from '../../components/ConfirmDialog'
import { ErrorBox } from '../../components/ErrorBox'
import { Field, Input } from '../../components/Field'
import { KeyValueList } from '../../components/KeyValue'
import { HopPath } from '../../components/NodeName'
import { useToast } from '../../components/Toast'
import { isRelay } from '../../lib/nodes'
import { decodeOutPath, parseHopsInput } from './nodeUtils'

function CurrentPath({ contact }: { contact: Contact }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [confirm, setConfirm] = useState(false)
  const p = decodeOutPath(contact)
  const reset = useMutation({
    mutationFn: () => api.resetPath(contact.public_key),
    onSuccess: () => {
      toast.success('Path reset', 'The next message will flood and learn a new route.')
      void qc.invalidateQueries({ queryKey: qk.contact(contact.public_key) })
    },
    onError: (e) => toast.error('Reset failed', e),
  })
  return (
    <Card
      title="Current out path"
      subtitle="The route the radio uses for direct messages to this node"
      actions={
        <Gate perm="network:diagnose" mode="disable">
          <Button size="sm" icon={<RotateCcw className="h-3.5 w-3.5" />} onClick={() => setConfirm(true)} disabled={!p.known} loading={reset.isPending}>
            Reset path
          </Button>
        </Gate>
      }
    >
      {p.known ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-1.5 text-sm">
            <span className="text-zinc-400">You</span>
            <span className="text-zinc-600" aria-hidden="true">
              →
            </span>
            <HopPath hops={p.hops} empty="(direct, no repeaters)" />
            <span className="text-zinc-600" aria-hidden="true">
              →
            </span>
            <span className="font-medium text-zinc-100">{contact.name || contact.public_key.slice(0, 8)}</span>
          </div>
          <KeyValueList
            items={[
              { k: 'Hops', v: p.hops.length },
              { k: 'Hash size', v: `${p.hashSize} byte${p.hashSize > 1 ? 's' : ''} per hop` },
              { k: 'Raw', v: <span className="font-mono text-xs">{contact.out_path || '—'}</span> },
            ]}
          />
        </div>
      ) : (
        <p className="text-sm text-amber-300">No route known: direct messages are flooded until a path is learned from a reply or discovery.</p>
      )}
      <ConfirmDialog
        open={confirm}
        title="Reset path?"
        body="The radio forgets its learned route and floods the next message to this node. Flooding uses more airtime across the mesh."
        confirmLabel="Reset"
        onCancel={() => setConfirm(false)}
        onConfirm={() => {
          setConfirm(false)
          reset.mutate()
        }}
      />
    </Card>
  )
}

function DiscoverPath({ contact }: { contact: Contact }) {
  const qc = useQueryClient()
  const cached = useQuery<PathResult>({ queryKey: qk.pathResult(contact.public_key), queryFn: skipToken, staleTime: Infinity })
  const disc = useMutation({
    mutationFn: () => api.discoverPath(contact.public_key),
    onSuccess: (r) => {
      qc.setQueryData(qk.pathResult(contact.public_key), r)
      void qc.invalidateQueries({ queryKey: qk.contact(contact.public_key) })
    },
  })
  const r = disc.data ?? cached.data
  return (
    <Card
      title="Discover path"
      subtitle="Floods a path request; the node answers with both directions"
      actions={
        <Gate perm="network:diagnose" mode="disable">
          <Button size="sm" variant="primary" icon={<Search className="h-3.5 w-3.5" />} onClick={() => disc.mutate()} loading={disc.isPending}>
            Discover
          </Button>
        </Gate>
      }
    >
      {disc.isPending && <p className="mb-2 text-xs text-zinc-400">Waiting for the reply over the air (up to 90 s)…</p>}
      <ErrorBox error={disc.error} title="Discovery failed" className="mb-3" />
      {r ? (
        <div className="space-y-2 text-sm">
          <div>
            <p className="text-xs font-medium tracking-wide text-zinc-400 uppercase">Out (us → them)</p>
            <HopPath hops={r.out_path} empty="direct" />
          </div>
          <div>
            <p className="text-xs font-medium tracking-wide text-zinc-400 uppercase">In (them → us)</p>
            <HopPath hops={r.in_path} empty="direct" />
          </div>
          <p className="text-xs text-zinc-500">
            {r.hash_size}-byte hop hashes. The radio stored the out path on the contact. Asymmetric routes are normal on LoRa.
          </p>
        </div>
      ) : (
        !disc.isPending && <p className="text-sm text-zinc-400">No discovery result yet.</p>
      )}
    </Card>
  )
}

function ManualPath({ contact }: { contact: Contact }) {
  const qc = useQueryClient()
  const toast = useToast()
  const { data: contacts } = useAllContacts()
  const relays = useMemo(() => (contacts ?? []).filter((c) => isRelay(c.type) && c.public_key !== contact.public_key), [contacts, contact.public_key])
  const current = decodeOutPath(contact)
  const [input, setInput] = useState(current.known ? current.hops.join(' ') : '')
  const [pick, setPick] = useState('')
  const parsed = parseHopsInput(input)
  const size = parsed.hops[0]?.length ? parsed.hops[0].length / 2 : 1
  const set = useMutation({
    mutationFn: () => api.setPath(contact.public_key, parsed.hops),
    onSuccess: () => {
      toast.success('Path set', `${parsed.hops.length} hops`)
      void qc.invalidateQueries({ queryKey: qk.contact(contact.public_key) })
    },
  })
  const addRelay = (name: string) => {
    const r = relays.find((c) => c.name === name || c.public_key === name)
    if (!r) return
    setInput((v) => `${v.trim()} ${r.public_key.slice(0, size * 2)}`.trim())
    setPick('')
  }
  return (
    <Card title="Set manual path" subtitle="Pin the route through specific repeaters (first hop nearest you)">
      <div className="space-y-3">
        <Field label="Hops" hint="Hex prefixes separated by spaces or commas, all the same size (1–3 bytes)" error={input && parsed.error ? parsed.error : undefined}>
          {(id, d) => <Input id={id} aria-describedby={d} value={input} onChange={(e) => setInput(e.target.value)} placeholder="a1 b2 c3" className="font-mono" spellCheck={false} />}
        </Field>
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Append repeater" className="min-w-56 flex-1">
            {(id) => (
              <>
                <Input
                  id={id}
                  list="path-relays"
                  value={pick}
                  onChange={(e) => setPick(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      addRelay(pick)
                    }
                  }}
                  placeholder="Type a repeater name"
                />
                <datalist id="path-relays">
                  {relays.map((r) => (
                    <option key={r.public_key} value={r.name || r.public_key}>
                      {r.public_key.slice(0, 8)}
                    </option>
                  ))}
                </datalist>
              </>
            )}
          </Field>
          <Button size="md" onClick={() => addRelay(pick)} disabled={!pick}>
            Append
          </Button>
        </div>
        {!parsed.error && (
          <div className="text-sm">
            <span className="text-xs text-zinc-400">Preview: </span>
            <HopPath hops={parsed.hops} link={false} />
          </div>
        )}
        <ErrorBox error={set.error} title="Could not set path" />
        <div className="flex justify-end">
          <Gate perm="network:diagnose" mode="disable">
            <Button variant="primary" icon={<Save className="h-3.5 w-3.5" />} disabled={!!parsed.error} loading={set.isPending} onClick={() => set.mutate()}>
              Write path to radio
            </Button>
          </Gate>
        </div>
      </div>
    </Card>
  )
}

export function PathTab({ contact }: { contact: Contact }) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="space-y-4">
        <CurrentPath contact={contact} />
        <DiscoverPath contact={contact} />
      </div>
      <ManualPath contact={contact} />
      <p className="flex items-center gap-1.5 text-xs text-zinc-500 lg:col-span-2">
        <Route className="h-3.5 w-3.5" aria-hidden="true" /> Hop prefixes that match more than one repeater are shown in amber with a “?”.
      </p>
    </div>
  )
}
