// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { Loader2 } from 'lucide-react'
import { Link, Navigate, useNavigate, useParams } from 'react-router'
import { PageHeader } from '../../components/PageHeader'
import { Tabs, type TabDef } from '../../components/Tabs'
import { DiscoverTool } from './DiscoverTool'
import { LinkTestWizard } from './LinkTestWizard'
import { RepeatTraceForm } from './RepeatTraceForm'
import { RunDetail } from './RunDetail'
import { RunsList } from './RunsList'
import { useDiagPolicy } from './shared'
import { TraceTool } from './TraceTool'

type Tool = 'trace' | 'link-test' | 'repeat-trace' | 'discover' | 'runs'

const TABS: TabDef<Tool>[] = [
  { id: 'trace', label: 'Trace' },
  { id: 'link-test', label: 'Link test' },
  { id: 'repeat-trace', label: 'Repeated trace' },
  { id: 'discover', label: 'Neighbour discovery' },
  { id: 'runs', label: 'Runs' },
]

function isTool(t: string | undefined): t is Tool {
  return TABS.some((x) => x.id === t)
}

export default function DiagnosticsPage() {
  const { tool, id } = useParams()
  const nav = useNavigate()
  const policy = useDiagPolicy()
  if (tool !== undefined && !isTool(tool)) return <Navigate to="/diagnostics" replace />
  const current: Tool = tool ?? 'trace'
  const runId = current === 'runs' && id ? Number(id) : null
  const running = policy.data?.running_id ?? 0

  return (
    <div>
      <PageHeader
        title="Diagnostics"
        subtitle="Traces, link tests and neighbour discovery. Every test transmits on the mesh: keep spacing generous."
        actions={
          running !== 0 && (
            <Link to={`/diagnostics/runs/${running}`} className="inline-flex items-center gap-1.5 rounded-md bg-sky-500/10 px-2.5 py-1 text-xs font-medium text-sky-300 ring-1 ring-sky-500/30 ring-inset hover:bg-sky-500/20">
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> Run #{running} in progress
            </Link>
          )
        }
      />
      <Tabs label="Diagnostic tools" tabs={TABS} value={current} onChange={(t) => nav(t === 'trace' ? '/diagnostics' : `/diagnostics/${t}`)} idPrefix="diag" className="mb-4" />
      <div role="tabpanel" id={`diag-panel-${current}`} aria-labelledby={`diag-${current}`}>
        {current === 'trace' && <TraceTool />}
        {current === 'link-test' && <LinkTestWizard />}
        {current === 'repeat-trace' && <RepeatTraceForm />}
        {current === 'discover' && <DiscoverTool />}
        {current === 'runs' && (runId && Number.isFinite(runId) ? <RunDetail key={runId} id={runId} /> : <RunsList />)}
      </div>
    </div>
  )
}
