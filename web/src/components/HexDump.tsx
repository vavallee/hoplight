// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { hexDump } from '../lib/hexdump'

export function HexDump({ hex, width = 16, label = 'Payload hex dump' }: { hex: string; width?: number; label?: string }) {
  const rows = hexDump(hex, width)
  if (rows.length === 0) return <p className="text-xs text-zinc-500">No bytes</p>
  return (
    <pre aria-label={label} className="overflow-x-auto rounded-md border border-zinc-800 bg-zinc-950 p-3 font-mono text-[11px] leading-5 text-zinc-300">
      {rows.map((r) => (
        <div key={r.offset} className="whitespace-pre">
          <span className="text-zinc-500 select-none">{r.offset}  </span>
          <span>{r.hex}</span>
          <span className="text-zinc-500 select-none">  │</span>
          <span className="text-emerald-300/80">{r.ascii}</span>
          <span className="text-zinc-500 select-none">│</span>
        </div>
      ))}
    </pre>
  )
}
