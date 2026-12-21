// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { ChevronDown, ChevronRight } from 'lucide-react'
import { Fragment, useState } from 'react'
import { Button } from '../../../components/Button'
import { Table, TableContainer, TBody, Td, Th, THead } from '../../../components/Table'
import { marginBand, MARGIN_WORD } from '../../../lib/signal'
import { describeDifference, describeRate, type Difference, type NeighbourChange, type RateDifference } from './compare'
import { usePeerLabel } from './usePeerLabel'
import { VerdictBadge } from './VerdictBadge'

const fmt = (v: number | null, d = 1) => (v === null ? '—' : v.toFixed(d))
const sgn = (v: number | null, d = 1) => (v === null ? '—' : `${v > 0 ? '+' : ''}${v.toFixed(d)}`)
const WORDS = { up: 'stronger', down: 'weaker' }

/** One direction: median margin in A and in B, the change, its interval, the sample counts and the verdict. */
function Direction({ d }: { d: Difference }) {
  return (
    <div className="space-y-0.5">
      <p className="font-mono text-xs tabular-nums text-zinc-100">
        {fmt(d.medA)} <span className="text-zinc-400">to</span> {fmt(d.medB)} dB
        {d.medB !== null && <span className="ml-1 text-[10px] text-zinc-400">{MARGIN_WORD[marginBand(d.medB)]}</span>}
      </p>
      <p className="font-mono text-[11px] tabular-nums text-zinc-300">
        {sgn(d.diff)} dB{d.lo !== null && d.hi !== null && <span className="text-zinc-400"> ({fmt(d.lo)} to {fmt(d.hi)})</span>}
      </p>
      <p className="font-mono text-[11px] tabular-nums text-zinc-400">
        n {d.nA} / {d.nB}
      </p>
      <VerdictBadge verdict={d.verdict} up={WORDS.up} down={WORDS.down} />
    </div>
  )
}

function Reply({ r }: { r: RateDifference }) {
  const pc = (v: number | null) => (v === null ? '—' : `${Math.round(v * 100)}%`)
  return (
    <div className="space-y-0.5">
      <p className="font-mono text-xs tabular-nums text-zinc-100">
        {pc(r.rateA)} <span className="text-zinc-400">to</span> {pc(r.rateB)}
      </p>
      <p className="font-mono text-[11px] tabular-nums text-zinc-400">
        n {r.nA} / {r.nB}
      </p>
      {r.nA + r.nB > 0 && <VerdictBadge verdict={r.verdict} />}
    </div>
  )
}

/**
 * One row per neighbour: median margin over the decode limit in each
 * direction in A and in B with the change, its interval and counts; the trace
 * reply rate; whether the neighbour was heard in each window. On a phone each
 * row is a card. "Details" gives the full sentence for each difference.
 */
/** `self` is the name of this page's repeater: "I" and "me" in a table are not clear when several repeaters are open. */
export function ChangeTable({ changes, selected, onSelect, self }: { changes: NeighbourChange[]; selected: string | null; onSelect: (peer: string) => void; self: string }) {
  const label = usePeerLabel()
  const [open, setOpen] = useState<string | null>(null)
  if (changes.length === 0) return <p className="text-sm text-zinc-400">No neighbour readings in either window.</p>
  return (
    <TableContainer label="Change per neighbour">
      <Table>
        <THead>
          <tr>
            <Th>Neighbour</Th>
            <Th>{self} hears it (margin, dB)</Th>
            <Th>It hears {self} (margin, dB)</Th>
            <Th>Trace replies</Th>
            <Th>Heard</Th>
          </tr>
        </THead>
        <TBody>
          {changes.map((c) => {
            const expanded = open === c.peer
            return (
              <Fragment key={c.peer}>
                <tr className={selected === c.peer ? 'bg-zinc-800/40' : undefined}>
                  <Td className="align-top">
                    <div className="space-y-1">
                      <p className="text-sm font-medium text-zinc-100">{label(c.peer)}</p>
                      {c.sfChanged && <p className="text-[11px] text-amber-300">Spreading factor differs between the windows; margins are compared, not raw SNR.</p>}
                      <div className="flex flex-wrap gap-1">
                        <Button size="xs" aria-expanded={expanded} aria-controls={`why-${c.peer}`} icon={expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />} onClick={() => setOpen(expanded ? null : c.peer)}>
                          Details<span className="sr-only"> for {label(c.peer)}</span>
                        </Button>
                        <Button size="xs" aria-pressed={selected === c.peer} onClick={() => onSelect(c.peer)}>
                          {selected === c.peer ? 'Charted' : 'Chart this'}
                          <span className="sr-only"> neighbour {label(c.peer)}</span>
                        </Button>
                      </div>
                    </div>
                  </Td>
                  <Td className="align-top">
                    <Direction d={c.rx} />
                  </Td>
                  <Td className="align-top">
                    <Direction d={c.tx} />
                  </Td>
                  <Td className="align-top">
                    <Reply r={c.reply} />
                  </Td>
                  <Td className="align-top text-xs text-zinc-300">
                    A: {c.heardA ? 'yes' : 'no'}
                    <br />
                    B: {c.heardB ? 'yes' : 'no'}
                  </Td>
                </tr>
                {expanded && (
                  <tr id={`why-${c.peer}`}>
                    <Td colSpan={5} className="bg-zinc-950/40 text-xs text-zinc-300">
                      <ul className="space-y-1">
                        <li>
                          <span className="font-medium text-zinc-100">{self} hears it. </span>
                          {describeDifference(c.rx, 'dB', WORDS)}
                        </li>
                        <li>
                          <span className="font-medium text-zinc-100">It hears {self}. </span>
                          {describeDifference(c.tx, 'dB', WORDS)}
                        </li>
                        <li>
                          <span className="font-medium text-zinc-100">Trace replies. </span>
                          {describeRate(c.reply)}
                        </li>
                      </ul>
                    </Td>
                  </tr>
                )}
              </Fragment>
            )
          })}
        </TBody>
      </Table>
    </TableContainer>
  )
}
