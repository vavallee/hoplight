// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useQuery } from '@tanstack/react-query'
import { ExternalLink } from 'lucide-react'
import type { ReactNode } from 'react'
import { api } from '../../api/client'
import { qk } from '../../api/queryKeys'
import { Card } from '../../components/Card'
import { KeyPrefix } from '../../components/CopyText'
import { ErrorBox } from '../../components/ErrorBox'
import { KeyValueList } from '../../components/KeyValue'
import { PageHeader } from '../../components/PageHeader'
import { LoadingBlock } from '../../components/Spinner'
import { REPO_URL, buildChannel, releaseUrl } from './aboutInfo'

function Out({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sky-400 hover:underline">
      {children}
      <ExternalLink className="size-3" aria-hidden />
    </a>
  )
}

export default function AboutPage() {
  const q = useQuery({ queryKey: qk.info, queryFn: api.info, staleTime: 5 * 60_000 })
  const info = q.data
  const notes = info ? releaseUrl(info.version) : null
  const hasCommit = !!info && info.commit !== '' && info.commit !== 'unknown'
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader title="About HopLight" subtitle="Manage and monitor a MeshCore network from a browser." />
      <Card title="Version">
        {q.isPending && <LoadingBlock />}
        {q.isError && <ErrorBox error={q.error} title="Could not read the version" />}
        {info && (
          <KeyValueList
            items={[
              { k: 'Version', v: info.version },
              { k: 'Build', v: buildChannel(info.version) },
              { k: 'Commit', v: hasCommit ? <KeyPrefix value={info.commit} full /> : '—' },
            ]}
          />
        )}
      </Card>
      <Card title="Project">
        <ul className="space-y-2 text-sm">
          {notes && (
            <li>
              <Out href={notes}>Release notes</Out>
            </li>
          )}
          <li>
            <Out href={REPO_URL}>Source code</Out>
          </li>
          <li>
            <Out href={`${REPO_URL}/issues`}>Report an issue</Out>
            <span className="text-zinc-400"> with the version and commit above.</span>
          </li>
          <li>
            <a href={info?.openapi ?? '/api/v1/openapi.yaml'} className="text-sky-400 hover:underline">
              API description
            </a>
          </li>
        </ul>
        <p className="mt-4 text-xs text-zinc-400">Free software under the GNU General Public License, version 3 or later (GPL-3.0-or-later).</p>
      </Card>
    </div>
  )
}
