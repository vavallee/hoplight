// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useMutation } from '@tanstack/react-query'
import { Info, ShieldCheck } from 'lucide-react'
import { api } from '../../../api/client'
import type { Contact } from '../../../api/types'
import { Gate } from '../../../auth/Gate'
import { Button } from '../../../components/Button'
import { Card } from '../../../components/Card'
import { KeyPrefix } from '../../../components/CopyText'
import { ErrorBox } from '../../../components/ErrorBox'
import { KeyValueList } from '../../../components/KeyValue'
import { NodeName } from '../../../components/NodeName'
import { Table, TBody, Td, Th, THead, Tr } from '../../../components/Table'

export function AclCard({ contact }: { contact: Contact }) {
  const acl = useMutation({ mutationFn: () => api.repeaterAcl(contact.public_key) })
  return (
    <Card
      title="Access control list"
      flush
      actions={
        <Gate perm="repeater:admin" mode="disable">
          <Button size="sm" icon={<ShieldCheck className="h-3.5 w-3.5" />} loading={acl.isPending} onClick={() => acl.mutate()}>
            Fetch ACL
          </Button>
        </Gate>
      }
    >
      {acl.error ? (
        <div className="p-4">
          <ErrorBox error={acl.error} title="ACL request failed" />
        </div>
      ) : acl.data ? (
        acl.data.length === 0 ? (
          <p className="p-4 text-sm text-zinc-400">The ACL is empty.</p>
        ) : (
          <Table>
            <THead>
              <tr>
                <Th>Client</Th>
                <Th className="hidden sm:table-cell">Prefix</Th>
                <Th>Role</Th>
                <Th className="text-right">Perms</Th>
              </tr>
            </THead>
            <TBody>
              {acl.data.map((e) => (
                <Tr key={e.prefix}>
                  <Td>
                    <NodeName id={e.prefix} />
                  </Td>
                  <Td className="hidden sm:table-cell">
                    <KeyPrefix value={e.prefix} />
                  </Td>
                  <Td>{e.role}</Td>
                  <Td className="text-right font-mono text-xs">0x{e.permissions.toString(16)}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        )
      ) : (
        <p className="p-4 text-sm text-zinc-400">Requires an admin login on the repeater.</p>
      )}
    </Card>
  )
}

export function OwnerCard({ contact }: { contact: Contact }) {
  const owner = useMutation({ mutationFn: () => api.ownerInfo(contact.public_key) })
  return (
    <Card
      title="Owner info"
      actions={
        <Gate perm="network:diagnose" mode="disable">
          <Button size="sm" icon={<Info className="h-3.5 w-3.5" />} loading={owner.isPending} onClick={() => owner.mutate()}>
            Request
          </Button>
        </Gate>
      }
    >
      <ErrorBox error={owner.error} title="Owner info request failed" />
      {owner.data ? (
        <KeyValueList
          items={[
            { k: 'Name', v: owner.data.name || '—' },
            { k: 'Firmware', v: owner.data.firmware_version || '—' },
            { k: 'Owner', v: <span className="whitespace-pre-wrap">{owner.data.owner || '—'}</span> },
          ]}
        />
      ) : (
        !owner.error && <p className="text-sm text-zinc-400">Firmware version and owner contact text set by the operator.</p>
      )}
    </Card>
  )
}
