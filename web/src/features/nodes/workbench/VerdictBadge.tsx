// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { ArrowDownRight, ArrowUpRight, HelpCircle, Minus } from 'lucide-react'
import { Badge } from '../../../components/Badge'
import type { Verdict } from './compare'

const WORDS: Record<Verdict, { text: string; tone: 'sky' | 'neutral' | 'amber'; Icon: typeof Minus }> = {
  higher: { text: 'higher in B', tone: 'sky', Icon: ArrowUpRight },
  lower: { text: 'lower in B', tone: 'sky', Icon: ArrowDownRight },
  'within scatter': { text: 'within scatter', tone: 'neutral', Icon: Minus },
  'too few samples': { text: 'too few samples', tone: 'amber', Icon: HelpCircle },
}

/**
 * The verdict of one comparison, as an icon and words. It says which way the
 * figure moved, never whether that is good: that depends on the figure.
 */
export function VerdictBadge({ verdict, up = 'higher', down = 'lower' }: { verdict: Verdict; up?: string; down?: string }) {
  const w = WORDS[verdict]
  const text = verdict === 'higher' ? `${up} in B` : verdict === 'lower' ? `${down} in B` : w.text
  return (
    <Badge tone={w.tone}>
      <w.Icon className="h-3 w-3" aria-hidden="true" />
      {text}
    </Badge>
  )
}
