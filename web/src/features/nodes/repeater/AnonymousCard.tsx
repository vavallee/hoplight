// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useMutation } from '@tanstack/react-query'
import { Link } from 'react-router'
import { api } from '../../../api/client'
import type { Contact } from '../../../api/types'
import { Gate } from '../../../auth/Gate'
import { Button } from '../../../components/Button'
import { Card } from '../../../components/Card'
import { ErrorBox } from '../../../components/ErrorBox'
import { KeyValueList } from '../../../components/KeyValue'
import { absoluteTime } from '../../../lib/format'

/** The repeater's clock against this browser's, e.g. "12 s ahead". */
function clockOffset(serverSecs: number): string {
  const d = Math.round(serverSecs - Date.now() / 1000)
  if (Math.abs(d) < 2) return 'in step with this browser'
  return `${Math.abs(d)} s ${d > 0 ? 'ahead of' : 'behind'} this browser`
}

type Answer = { what: 'owner' | 'regions' | 'basic'; items: { k: string; v: string }[] }

/**
 * Questions a repeater answers without a login (anonymous requests). It
 * answers only requests that reach it direct, so a known path is needed, and
 * only 4 per 3 minutes.
 */
export function AnonymousCard({ contact }: { contact: Contact }) {
  const ask = useMutation({
    mutationFn: async (what: Answer['what']): Promise<Answer> => {
      const key = contact.public_key
      if (what === 'owner') {
        const r = await api.anonOwner(key)
        return {
          what,
          items: [
            { k: 'Name', v: r.name || '—' },
            { k: 'Owner', v: r.owner || '—' },
            { k: 'Clock', v: `${absoluteTime(r.server_time * 1000)} (${clockOffset(r.server_time)})` },
          ],
        }
      }
      if (what === 'regions') {
        const r = await api.anonRegions(key)
        return {
          what,
          items: [
            { k: 'Floods for', v: [...(r.wildcard ? ['all packets (*)'] : []), ...r.regions].join(', ') || 'nothing' },
            { k: 'Clock', v: `${absoluteTime(r.server_time * 1000)} (${clockOffset(r.server_time)})` },
          ],
        }
      }
      const r = await api.anonBasic(key)
      return {
        what,
        items: [
          { k: 'Clock', v: `${absoluteTime(r.server_time * 1000)} (${clockOffset(r.server_time)})` },
          { k: 'Forwarding', v: r.disabled ? 'Disabled: forwarding is switched off' : 'On' },
          { k: 'Bridge', v: r.bridge || 'No' },
        ],
      }
    },
  })
  const noPath = contact.out_path_len < 0
  return (
    <Card
      title="Without logging in"
      actions={
        <Gate perm="network:diagnose" mode="disable">
          <div className="flex gap-1.5">
            {(
              [
                ['owner', 'Owner'],
                ['regions', 'Regions'],
                ['basic', 'Clock'],
              ] as const
            ).map(([what, label]) => (
              <Button key={what} size="sm" loading={ask.isPending && ask.variables === what} disabled={ask.isPending} onClick={() => ask.mutate(what)}>
                {label}
              </Button>
            ))}
          </div>
        </Gate>
      }
    >
      <ErrorBox error={ask.error} title="Request failed" />
      {ask.data && !ask.isPending ? (
        <KeyValueList items={ask.data.items.map((i) => ({ k: i.k, v: <span className="whitespace-pre-wrap">{i.v}</span> }))} />
      ) : (
        !ask.error && (
          <p className="text-sm text-zinc-400">
            Owner text, the regions it floods for and its clock. The repeater answers these only when the request reaches it directly (it answers 4 every 3
            minutes), so the radio needs a known path to it.
          </p>
        )
      )}
      {noPath && (
        <p className="mt-2 text-xs text-amber-300">
          No direct path is known for this repeater yet. Log in or <Link className="underline" to={`/nodes/${contact.public_key}/path`}>discover a path</Link> first.
        </p>
      )}
    </Card>
  )
}
