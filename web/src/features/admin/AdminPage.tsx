// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useNavigate, useParams } from 'react-router'
import { useAuth } from '../../auth/AuthContext'
import { EmptyState } from '../../components/EmptyState'
import { PageHeader } from '../../components/PageHeader'
import { Tabs } from '../../components/Tabs'
import { TokensPanel } from '../account/TokensPanel'
import { AuditPanel } from './AuditPanel'
import { IntegrationsPanel } from './IntegrationsPanel'
import { UsersPanel } from './UsersPanel'

type Tab = 'users' | 'tokens' | 'integrations' | 'audit'
const TABS: { id: Tab; label: string }[] = [
  { id: 'users', label: 'Users' },
  { id: 'tokens', label: 'API tokens' },
  { id: 'integrations', label: 'Integrations' },
  { id: 'audit', label: 'Audit log' },
]

export default function AdminPage() {
  const { can } = useAuth()
  const { tab = 'users' } = useParams()
  const nav = useNavigate()
  if (!can('admin')) return <EmptyState title="Administrators only" hint='This area requires the "admin" permission.' />
  const t = (TABS.some((x) => x.id === tab) ? tab : 'users') as Tab
  return (
    <div className="space-y-4">
      <PageHeader title="Administration" subtitle="Users, tokens, outbound integrations and the audit trail" />
      <Tabs label="Administration sections" tabs={TABS} value={t} onChange={(id) => nav(`/admin/${id}`)} idPrefix="admin" />
      <div role="tabpanel" id={`admin-panel-${t}`} aria-labelledby={`admin-${t}`}>
        {t === 'users' && <UsersPanel />}
        {t === 'tokens' && <TokensPanel all />}
        {t === 'integrations' && <IntegrationsPanel />}
        {t === 'audit' && <AuditPanel />}
      </div>
    </div>
  )
}
