// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useQuery } from '@tanstack/react-query'
import { api } from '../../api/client'
import { qk } from '../../api/queryKeys'
import type { Packet } from '../../api/types'
import { Badge } from '../../components/Badge'
import { KeyPrefix } from '../../components/CopyText'
import { ErrorBox } from '../../components/ErrorBox'
import { KeyValueList } from '../../components/KeyValue'
import { Drawer } from '../../components/Modal'
import { RelativeTime } from '../../components/RelativeTime'
import { RssiPill, SnrPill } from '../../components/SignalPill'
import { NodeName } from '../../components/NodeName'
import { LoadingBlock } from '../../components/Spinner'
import { absoluteTime } from '../../lib/format'
import { payloadTypeName } from '../../lib/nodes'
import { EchoCopies } from '../health/EchoPlot'
import { DissectionView } from './Dissection'

/** Detail drawer for one stored packet: reception metadata + dissection. */
export function PacketDrawer({ packet, onClose }: { packet: Packet | null; onClose: () => void }) {
  const id = packet?.id ?? 0
  const { data, isLoading, error } = useQuery({
    queryKey: qk.packet(id),
    queryFn: () => api.packet(id),
    enabled: id > 0,
    staleTime: Infinity,
  })
  const p = data?.packet ?? packet
  return (
    <Drawer
      open={!!packet}
      onClose={onClose}
      width="lg"
      title={p ? `${payloadTypeName(p.payload_type)} packet #${p.id}` : 'Packet'}
      subtitle={p ? <RelativeTime ms={p.received_at} /> : undefined}
    >
      {p && (
        <div className="space-y-5">
          <KeyValueList
            cols={2}
            items={[
              { k: 'Received', v: absoluteTime(p.received_at) },
              { k: 'Hash', v: <KeyPrefix value={p.hash} chars={16} /> },
              { k: 'SNR', v: <SnrPill snr={p.snr} /> },
              { k: 'RSSI', v: <RssiPill rssi={p.rssi} /> },
              { k: 'Source', v: p.src_hash ? <NodeName id={p.src_hash} showPrefix /> : '—' },
              { k: 'Destination', v: p.dst_hash ? <NodeName id={p.dst_hash} showPrefix /> : '—' },
              {
                k: 'Flags',
                v: (
                  <span className="inline-flex gap-1">
                    {p.decrypted ? <Badge tone="emerald">decrypted</Badge> : <Badge>encrypted</Badge>}
                    {p.duplicate && <Badge tone="amber">duplicate</Badge>}
                  </span>
                ),
              },
              { k: 'Message', v: p.message_id ? `#${p.message_id}` : '—' },
            ]}
          />
          {p.summary && <p className="rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm break-words text-zinc-200">{p.summary}</p>}
          {p.route_type <= 1 && p.payload_type >= 0 && (
            <section className="space-y-2">
              <h3 className="text-sm font-medium text-zinc-200">Copies heard</h3>
              <EchoCopies hash={p.hash} around={p.received_at} />
            </section>
          )}
          {isLoading && <LoadingBlock label="Dissecting…" />}
          <ErrorBox error={error} title="Could not load packet" />
          {data && <DissectionView d={data.decoded} rawHex={data.packet.raw} />}
        </div>
      )}
    </Drawer>
  )
}
