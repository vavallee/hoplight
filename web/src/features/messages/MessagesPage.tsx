// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import clsx from 'clsx'
import { MessageSquare } from 'lucide-react'
import { useNavigate, useParams } from 'react-router'
import { EmptyState } from '../../components/EmptyState'
import { ConversationList } from './ConversationList'
import { convKey, parseConvKey } from './conv'
import { Thread } from './Thread'

export default function MessagesPage() {
  const { conv } = useParams()
  const navigate = useNavigate()
  const ref = parseConvKey(conv)
  const selected = ref ? convKey(ref) : null
  return (
    <div className="flex h-full min-h-0">
      <aside className={clsx('min-h-0 w-full shrink-0 border-r border-zinc-800 bg-zinc-950 md:flex md:w-72 lg:w-80', ref ? 'hidden' : 'flex')}>
        <div className="min-h-0 w-full">
          <ConversationList selected={selected} onSelect={(r) => navigate(`/messages/${convKey(r)}`)} />
        </div>
      </aside>
      <section className={clsx('min-h-0 min-w-0 flex-1 flex-col bg-zinc-950', ref ? 'flex' : 'hidden md:flex')} aria-label="Conversation">
        {ref ? (
          <Thread key={selected} conv={ref} onBack={() => navigate('/messages')} />
        ) : conv ? (
          <EmptyState title="Unknown conversation" hint="The link does not name a valid direct message or channel." />
        ) : (
          <EmptyState icon={<MessageSquare className="h-8 w-8" />} title="Select a conversation" hint="Direct messages and channels appear on the left. Start a DM with New." />
        )}
      </section>
    </div>
  )
}
