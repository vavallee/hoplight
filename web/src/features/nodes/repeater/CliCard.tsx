// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { skipToken, useMutation, useQuery } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { api } from '../../../api/client'
import { qk } from '../../../api/queryKeys'
import type { Contact } from '../../../api/types'
import type { CliLogEntry } from '../../../api/wsCache'
import { useCan } from '../../../auth/AuthContext'
import { missingPermissionText } from '../../../auth/permissions'
import { Button } from '../../../components/Button'
import { Card } from '../../../components/Card'
import { Console, type ConsoleLine } from '../../../components/Console'
import { errorMessage } from '../../../components/Toast'

const SUGGESTIONS = ['ver', 'clock', 'clock sync', 'neighbors', 'get radio', 'get tx', 'get name', 'get advert.interval', 'get flood.max', 'advert', 'reboot']

let seq = 0

export function CliCard({ contact }: { contact: Contact }) {
  const can = useCan()
  const allowed = can('repeater:admin')
  const [local, setLocal] = useState<ConsoleLine[]>([])
  // Async replies arrive via WebSocket (repeater.cli events without a command,
  // e.g. late replies after the request timed out).
  const ws = useQuery<CliLogEntry[]>({ queryKey: qk.cliLog(contact.public_key), queryFn: skipToken, staleTime: Infinity })
  const push = (kind: ConsoleLine['kind'], text: string) => setLocal((l) => [...l.slice(-300), { id: `l${++seq}`, ts: Date.now(), kind, text }])
  const run = useMutation({
    mutationFn: (cmd: string) => api.repeaterCli(contact.public_key, cmd),
    onMutate: (cmd) => push('cmd', cmd),
    onSuccess: (r) => push('reply', r.reply || '(empty reply)'),
    onError: (e) => push('error', errorMessage(e)),
  })
  const lines = useMemo(() => {
    const asyncLines: ConsoleLine[] = (ws.data ?? [])
      .filter((e) => !e.command)
      .map((e, i) => ({ id: `w${i}-${e.ts}`, ts: e.ts, kind: 'info', text: `async reply: ${e.reply}` }))
    return [...local, ...asyncLines].sort((a, b) => a.ts - b.ts)
  }, [local, ws.data])
  return (
    <Card
      title="Remote CLI"
      subtitle="Commands are sent over the mesh as encrypted CLI messages; replies can take several seconds"
      actions={
        <Button size="xs" variant="ghost" onClick={() => setLocal([])} disabled={local.length === 0}>
          Clear
        </Button>
      }
    >
      <Console
        label={`cli-${contact.public_key.slice(0, 8)}`}
        lines={lines}
        onSubmit={(cmd) => run.mutate(cmd)}
        busy={run.isPending}
        disabled={!allowed}
        disabledReason={missingPermissionText('repeater:admin')}
        suggestions={SUGGESTIONS}
        placeholder="e.g. ver, neighbors, get radio"
      />
      <p className="mt-2 text-xs text-zinc-500">Log in first. Commands that change settings take effect immediately on the remote node; “reboot” drops it off the mesh briefly.</p>
    </Card>
  )
}
