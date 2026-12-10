// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useState } from 'react'
import { useInfiniteQuery } from '@tanstack/react-query'
import { api } from '../../api/client'
import { qk } from '../../api/queryKeys'
import type { AuditEntry } from '../../api/types'
import { Badge } from '../../components/Badge'
import { Button } from '../../components/Button'
import { Card } from '../../components/Card'
import { EmptyState } from '../../components/EmptyState'
import { ErrorBox } from '../../components/ErrorBox'
import { Input, Select } from '../../components/Field'
import { RelativeTime } from '../../components/RelativeTime'
import { LoadingBlock } from '../../components/Spinner'
import { Table, TableContainer, TBody, Td, Th, THead, Tr } from '../../components/Table'

const PAGE = 100
const PREFIXES = ['', 'auth.', 'user.', 'token.', 'radio.', 'contact.', 'channel.', 'repeater.', 'diag.', 'integration.']

function detailText(d: unknown): string {
  if (d === null || d === undefined) return ''
  if (typeof d === 'object' && Object.keys(d as object).length === 0) return ''
  try {
    return JSON.stringify(d)
  } catch {
    return String(d)
  }
}

export function AuditPanel() {
  const [action, setAction] = useState('')
  const [custom, setCustom] = useState('')
  const filter = custom.trim() || action
  const q = useInfiniteQuery({
    queryKey: qk.audit(filter),
    queryFn: ({ pageParam }) => api.audit({ action: filter || undefined, before: pageParam, limit: PAGE }),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (last: AuditEntry[]) => (last.length === PAGE ? last[last.length - 1].id : undefined),
  })
  const rows = q.data?.pages.flat() ?? []
  return (
    <Card
      title="Audit log"
      subtitle="Every privileged action, newest first"
      flush
      actions={
        <div className="flex items-center gap-2">
          <Select aria-label="Action prefix" className="h-7 w-36 py-0 text-xs" value={action} onChange={(e) => setAction(e.target.value)}>
            {PREFIXES.map((p) => (
              <option key={p} value={p}>
                {p || 'All actions'}
              </option>
            ))}
          </Select>
          <Input aria-label="Custom action prefix" placeholder="prefix, e.g. radio.private" className="h-7 w-48 py-0 text-xs" value={custom} onChange={(e) => setCustom(e.target.value)} />
        </div>
      }
    >
      {q.isLoading ? (
        <LoadingBlock />
      ) : q.error ? (
        <div className="p-4">
          <ErrorBox error={q.error} />
        </div>
      ) : rows.length === 0 ? (
        <EmptyState title="No audit entries" hint={filter ? `Nothing matches "${filter}".` : undefined} />
      ) : (
        <>
          <TableContainer label="Audit entries" maxHeight="65vh">
            <Table>
              <THead>
                <tr>
                  <Th>Time</Th>
                  <Th>Actor</Th>
                  <Th>Action</Th>
                  <Th>Target</Th>
                  <Th>Outcome</Th>
                  <Th>IP</Th>
                  <Th>Detail</Th>
                </tr>
              </THead>
              <TBody>
                {rows.map((e) => (
                  <Tr key={e.id}>
                    <Td className="text-xs whitespace-nowrap text-zinc-400">
                      <RelativeTime ms={e.ts} />
                    </Td>
                    <Td className="text-xs">{e.actor}</Td>
                    <Td className="font-mono text-xs">{e.action}</Td>
                    <Td className="max-w-48 truncate font-mono text-xs" title={e.target}>
                      {e.target}
                    </Td>
                    <Td>
                      <Badge tone={e.outcome === 'ok' ? 'emerald' : e.outcome === 'denied' ? 'amber' : 'red'}>{e.outcome}</Badge>
                    </Td>
                    <Td className="font-mono text-xs text-zinc-400">{e.ip}</Td>
                    <Td className="max-w-md truncate font-mono text-[11px] text-zinc-400" title={detailText(e.detail)}>
                      {detailText(e.detail)}
                    </Td>
                  </Tr>
                ))}
              </TBody>
            </Table>
          </TableContainer>
          <div className="flex justify-center border-t border-zinc-800 p-2">
            {q.hasNextPage ? (
              <Button size="sm" loading={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
                Load older
              </Button>
            ) : (
              <span className="text-xs text-zinc-500">End of log</span>
            )}
          </div>
        </>
      )}
    </Card>
  )
}
