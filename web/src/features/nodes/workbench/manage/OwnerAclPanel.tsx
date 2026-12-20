// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { skipToken, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Info, ShieldCheck } from 'lucide-react'
import { api } from '../../../../api/client'
import type { ACLEntry, Contact, OwnerInfo } from '../../../../api/types'
import { Gate } from '../../../../auth/Gate'
import { Button } from '../../../../components/Button'
import { Card } from '../../../../components/Card'
import { KeyPrefix } from '../../../../components/CopyText'
import { ErrorBox } from '../../../../components/ErrorBox'
import { NodeName } from '../../../../components/NodeName'
import { RelativeTime } from '../../../../components/RelativeTime'
import { requestKey } from '../useInFlight'
import { decodePermissions } from './acl'

const ownerKey = (key: string) => ['repeater', 'owner', key] as const
const aclKey = (key: string) => ['repeater', 'acl', key] as const

export function OwnerPanel({ contact }: { contact: Contact }) {
  const key = contact.public_key
  const qc = useQueryClient()
  const cached = useQuery<OwnerInfo>({ queryKey: ownerKey(key), queryFn: skipToken, staleTime: Infinity })
  const owner = useMutation({
    mutationKey: requestKey(key, 'owner info'),
    mutationFn: () => api.ownerInfo(key),
    onSuccess: (o) => qc.setQueryData(ownerKey(key), o),
  })
  const o = cached.data
  return (
    <Card
      title="Owner info"
      subtitle={o ? <>Requested <RelativeTime ms={cached.dataUpdatedAt} /></> : undefined}
      actions={
        <Gate perm="network:diagnose" mode="disable">
          <Button size="sm" icon={<Info className="h-3.5 w-3.5" />} loading={owner.isPending} onClick={() => owner.mutate()}>
            Request
          </Button>
        </Gate>
      }
    >
      <ErrorBox error={owner.error} title="Owner info request failed" />
      {o ? (
        <dl className="space-y-1 text-sm">
          <div className="flex flex-wrap justify-between gap-x-3">
            <dt className="text-zinc-400">Name</dt>
            <dd className="text-zinc-100">{o.name || '—'}</dd>
          </div>
          <div className="flex flex-wrap justify-between gap-x-3">
            <dt className="text-zinc-400">Firmware</dt>
            <dd className="text-zinc-100">{o.firmware_version || '—'}</dd>
          </div>
          <div>
            <dt className="text-zinc-400">Owner text</dt>
            <dd className="whitespace-pre-wrap break-words text-zinc-100">{o.owner || '—'}</dd>
          </div>
        </dl>
      ) : (
        !owner.error && <p className="text-sm text-zinc-300">Firmware version and the owner contact text the operator set.</p>
      )}
    </Card>
  )
}

export function AclPanel({ contact }: { contact: Contact }) {
  const key = contact.public_key
  const qc = useQueryClient()
  const cached = useQuery<ACLEntry[]>({ queryKey: aclKey(key), queryFn: skipToken, staleTime: Infinity })
  const acl = useMutation({
    mutationKey: requestKey(key, 'acl'),
    mutationFn: () => api.repeaterAcl(key),
    onSuccess: (a) => qc.setQueryData(aclKey(key), a),
  })
  const list = cached.data
  return (
    <Card
      title="Access list"
      subtitle={list ? <>Requested <RelativeTime ms={cached.dataUpdatedAt} />, {list.length} {list.length === 1 ? 'entry' : 'entries'}</> : 'Who may log in, and what each may do'}
      actions={
        <Gate perm="repeater:admin" mode="disable">
          <Button size="sm" icon={<ShieldCheck className="h-3.5 w-3.5" />} loading={acl.isPending} onClick={() => acl.mutate()}>
            Fetch ACL
          </Button>
        </Gate>
      }
    >
      <ErrorBox error={acl.error} title="ACL request failed" />
      {list ? (
        list.length === 0 ? (
          <p className="text-sm text-zinc-300">The access list is empty.</p>
        ) : (
          <ul className="divide-y divide-zinc-800/70 text-sm">
            {list.map((e) => (
              <li key={e.prefix} className="py-1.5">
                <div className="flex flex-wrap items-center gap-x-2">
                  <NodeName id={e.prefix} />
                  <KeyPrefix value={e.prefix} />
                </div>
                <p className="text-xs text-zinc-300">{decodePermissions(e.permissions).text}</p>
              </li>
            ))}
          </ul>
        )
      ) : (
        !acl.error && <p className="text-sm text-zinc-300">Requires an admin login on the repeater.</p>
      )}
    </Card>
  )
}
