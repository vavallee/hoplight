// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useQuery } from '@tanstack/react-query'
import { ArrowLeft } from 'lucide-react'
import { Link, useNavigate, useParams } from 'react-router'
import { ApiError, api } from '../../api/client'
import { useAllContacts, useRadio } from '../../api/hooks'
import { useCan } from '../../auth/AuthContext'
import { qk } from '../../api/queryKeys'
import { Badge, NodeTypeBadge } from '../../components/Badge'
import { KeyPrefix } from '../../components/CopyText'
import { EmptyState } from '../../components/EmptyState'
import { ErrorBox } from '../../components/ErrorBox'
import { RelativeTime } from '../../components/RelativeTime'
import { SignalPair } from '../../components/SignalPill'
import { LoadingBlock } from '../../components/Spinner'
import { Tabs, type TabDef } from '../../components/Tabs'
import { isRelay } from '../../lib/nodes'
import { AdvertsTab } from './AdvertsTab'
import { FavoriteToggle } from './FavoriteToggle'
import { MessagesTab } from './MessagesTab'
import { OverviewTab } from './OverviewTab'
import { PathTab } from './PathTab'
import { RepeaterTab } from './RepeaterTab'

type TabId = 'overview' | 'messages' | 'path' | 'adverts' | 'admin'

const KEY_RE = /^[0-9a-f]{64}$/

export default function NodeDetailPage() {
  const params = useParams<{ key: string; tab?: string }>()
  const key = (params.key ?? '').toLowerCase()
  const navigate = useNavigate()
  const can = useCan()
  const myName = useRadio().data?.state?.self?.name
  const all = useAllContacts()
  const cached = all.data?.find((c) => c.public_key === key)
  const valid = KEY_RE.test(key)
  const { data: contact, isLoading, error } = useQuery({
    queryKey: qk.contact(key),
    queryFn: () => api.contact(key),
    enabled: valid,
    placeholderData: cached,
  })

  if (!valid) return <EmptyState title="Invalid node key" hint="Node URLs use the full 64-character public key." />
  if (isLoading && !contact) return <LoadingBlock label="Loading node…" />
  if (!contact) {
    if (error instanceof ApiError && error.status === 404) {
      return <EmptyState title="Unknown node" hint="This key has not been heard on the mesh." action={<Link className="text-sm text-emerald-400 hover:underline" to="/nodes">Back to nodes</Link>} />
    }
    return <ErrorBox error={error} title="Could not load node" />
  }

  const relay = isRelay(contact.type)
  // Repeaters and room servers open on their controls for anyone who may use
  // them; everyone else, and every other node type, opens on the overview.
  const manageFirst = relay && can('repeater:admin')
  const manage: TabDef<TabId> = { id: 'admin', label: contact.type === 3 ? 'Manage room' : 'Manage repeater', hidden: !relay }
  const tabs: TabDef<TabId>[] = [
    ...(manageFirst ? [manage] : []),
    { id: 'overview', label: 'Overview' },
    { id: 'messages', label: 'Messages', hidden: contact.type !== 1 && contact.type !== 3 },
    { id: 'path', label: 'Path' },
    { id: 'adverts', label: 'Adverts' },
    ...(manageFirst ? [] : [manage]),
  ]
  const defaultTab: TabId = manageFirst ? 'admin' : 'overview'
  const visible = tabs.filter((t) => !t.hidden).map((t) => t.id)
  const tab: TabId = visible.includes(params.tab as TabId) ? (params.tab as TabId) : defaultTab
  const setTab = (t: TabId) => navigate(t === defaultTab ? `/nodes/${key}` : `/nodes/${key}/${t}`, { replace: true })
  const at = myName ?? 'my radio'

  return (
    <div className="space-y-4">
      <div>
        <Link to={relay ? '/repeaters' : '/nodes'} className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-zinc-200">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" /> {relay ? 'Repeaters' : 'Nodes'}
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
          <FavoriteToggle contact={contact} />
          <h1 className="min-w-0 truncate text-lg font-semibold text-zinc-100">{contact.name || '(unnamed node)'}</h1>
          <NodeTypeBadge type={contact.type} />
          {contact.blocked && <Badge tone="red">blocked</Badge>}
          {contact.on_radio ? (
            <Badge tone="emerald" title={`Stored in ${at}'s contact list`}>
              in radio contacts
            </Badge>
          ) : (
            <Badge title={`Known to HopLight but not stored in ${at}'s contact list`}>HopLight only</Badge>
          )}
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-400">
          <KeyPrefix value={contact.public_key} chars={16} />
          <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1" title={`Measured at ${at}, the radio HopLight is connected to`}>
            <span>
              Heard by {at} <RelativeTime secs={contact.last_seen} className="text-zinc-200" />
            </span>
            {contact.last_hops !== null && <span>{contact.last_hops === 0 ? 'direct' : `${contact.last_hops} hops`}</span>}
            <SignalPair snr={contact.last_snr} rssi={contact.last_rssi} />
          </span>
        </div>
      </div>

      <Tabs tabs={tabs} value={tab} onChange={setTab} label="Node sections" idPrefix="node" />
      <div role="tabpanel" id={`node-panel-${tab}`} aria-labelledby={`node-${tab}`}>
        {tab === 'overview' && <OverviewTab contact={contact} />}
        {tab === 'messages' && <MessagesTab contact={contact} />}
        {tab === 'path' && <PathTab contact={contact} />}
        {tab === 'adverts' && <AdvertsTab contact={contact} />}
        {tab === 'admin' && relay && <RepeaterTab contact={contact} />}
      </div>
    </div>
  )
}
