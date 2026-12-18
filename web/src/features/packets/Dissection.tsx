// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { Dissection } from '../../api/types'
import { Badge } from '../../components/Badge'
import { ErrorBox } from '../../components/ErrorBox'
import { HexDump } from '../../components/HexDump'
import { KeyValueList } from '../../components/KeyValue'
import { HopPath } from '../../components/NodeName'

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-xs font-semibold tracking-wide text-zinc-400 uppercase">{title}</h3>
      {children}
    </section>
  )
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function Scalar({ value }: { value: unknown }) {
  if (value === null || value === undefined) return <span className="text-zinc-500">null</span>
  if (typeof value === 'boolean') return <span className={value ? 'text-emerald-400' : 'text-zinc-400'}>{String(value)}</span>
  if (typeof value === 'number') return <span className="font-mono text-sky-300 tabular-nums">{value}</span>
  return <span className="font-mono break-all whitespace-pre-wrap text-zinc-200">{String(value)}</span>
}

/** Recursive key/value tree for decoded payload fields. Text only: values
 * come from over-the-air packets and are attacker-controlled. */
export function FieldTree({ value, depth = 0 }: { value: unknown; depth?: number }) {
  if (Array.isArray(value)) {
    if (value.length === 0) return <span className="text-zinc-500">[]</span>
    if (value.every((v) => !isRecord(v) && !Array.isArray(v))) {
      return (
        <span className="font-mono text-zinc-200">
          [
          {value.map((v, i) => (
            <span key={i}>
              {i > 0 && ', '}
              <Scalar value={v} />
            </span>
          ))}
          ]
        </span>
      )
    }
    return (
      <ol className="space-y-1 border-l border-zinc-800 pl-3">
        {value.map((v, i) => (
          <li key={i} className="text-xs">
            <span className="text-zinc-500">[{i}] </span>
            <FieldTree value={v} depth={depth + 1} />
          </li>
        ))}
      </ol>
    )
  }
  if (isRecord(value)) {
    const entries = Object.entries(value)
    if (entries.length === 0) return <span className="text-zinc-500">{'{}'}</span>
    return (
      <dl className={depth > 0 ? 'space-y-0.5 border-l border-zinc-800 pl-3' : 'space-y-0.5'}>
        {entries.map(([k, v]) => {
          const nested = isRecord(v) || (Array.isArray(v) && v.some((x) => isRecord(x) || Array.isArray(x)))
          return (
            <div key={k} className={nested ? 'text-xs' : 'flex gap-2 text-xs'}>
              <dt className="shrink-0 font-mono text-zinc-400">{k}</dt>
              <dd className="min-w-0">
                <FieldTree value={v} depth={depth + 1} />
              </dd>
            </div>
          )
        })}
      </dl>
    )
  }
  return <Scalar value={value} />
}

/** Layered breakdown of a packet from /packets/{id} or /packets/decode. */
export function DissectionView({ d, rawHex }: { d: Dissection; rawHex?: string }) {
  if (d.error) {
    return (
      <div className="space-y-4">
        <ErrorBox error={d.error} title="Could not parse packet" />
        {rawHex && (
          <Section title="Raw packet">
            <HexDump hex={rawHex} label="Raw packet hex dump" />
          </Section>
        )}
      </div>
    )
  }
  const h = d.header
  const fields = d.fields ?? {}
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        {d.type && <Badge tone="emerald">{d.type}</Badge>}
        {d.route && <Badge tone="sky">{d.route}</Badge>}
        {h?.hash && <span className="font-mono text-xs text-zinc-400">hash {h.hash}</span>}
      </div>
      {h && (
        <Section title="Header">
          <KeyValueList
            cols={2}
            items={[
              { k: 'Route type', v: `${h.route} (${d.route ?? '?'})` },
              { k: 'Payload type', v: `${h.type} (${d.type ?? '?'})` },
              { k: 'Version', v: h.version },
              { k: 'Transport codes', v: h.has_transport ? h.transport.map((t) => t.toString(16).padStart(4, '0')).join(' ') : 'none' },
              { k: 'Path length byte', v: <span className="font-mono">0x{h.path_len_byte.toString(16).padStart(2, '0')}</span> },
              { k: 'Hop hash size', v: `${h.path_hash_size} B` },
              { k: 'Hops', v: h.path_hops },
              { k: 'Hash', v: <span className="font-mono">{h.hash}</span> },
            ]}
          />
        </Section>
      )}
      <Section title={`Path (${d.path?.length ?? 0} hops)`}>
        {d.path && d.path.length > 0 ? (
          <div className="space-y-1">
            <HopPath hops={d.path} showPrefix />
            <p className="font-mono text-[11px] text-zinc-500">{d.path.join(' ')}</p>
          </div>
        ) : (
          <p className="text-xs text-zinc-500">No path bytes (direct from origin or zero-hop).</p>
        )}
      </Section>
      <Section title="Decoded fields">
        {Object.keys(fields).length > 0 ? (
          <div className="rounded-md border border-zinc-800 bg-zinc-950 p-3">
            <FieldTree value={fields} />
          </div>
        ) : (
          <p className="text-xs text-zinc-500">No decoder for this payload type, or the payload could not be decrypted.</p>
        )}
      </Section>
      <Section title={`Payload (${(d.payload?.length ?? 0) / 2} bytes)`}>
        <HexDump hex={d.payload ?? ''} />
      </Section>
      {rawHex && (
        <Section title={`Raw packet (${rawHex.length / 2} bytes)`}>
          <HexDump hex={rawHex} label="Raw packet hex dump" />
        </Section>
      )}
    </div>
  )
}
