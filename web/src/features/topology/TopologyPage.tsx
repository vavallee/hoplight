// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import cytoscape, { type Core, type LayoutOptions, type NodeSingular, type EdgeSingular, type StylesheetStyle } from 'cytoscape'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, ExternalLink, Maximize2, Network, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { api } from '../../api/client'
import { useContactIndex } from '../../api/hooks'
import { qk } from '../../api/queryKeys'
import type { TopoEdge, TopoNode, Topology } from '../../api/types'
import { Badge, NodeTypeBadge } from '../../components/Badge'
import { IconButton } from '../../components/Button'
import { KeyPrefix } from '../../components/CopyText'
import { EmptyState } from '../../components/EmptyState'
import { ErrorBox } from '../../components/ErrorBox'
import { Segmented, Select } from '../../components/Field'
import { KeyValueList } from '../../components/KeyValue'
import { Drawer } from '../../components/Modal'
import { NodeName } from '../../components/NodeName'
import { RelativeTime } from '../../components/RelativeTime'
import { SnrPill } from '../../components/SignalPill'
import { Spinner } from '../../components/Spinner'
import { TIME_WINDOWS } from '../../lib/format'
import { NODE_COLOR, NODE_TYPES } from '../../lib/nodes'
import { LEVEL_COLOR } from '../../lib/signal'
import { LivePackets } from '../live/LivePackets'
import { buildElements, edgeId, hopLevels, UNRESOLVED_COLOR } from './graph'

type LayoutName = 'cose' | 'concentric'
type Selection = { kind: 'node'; id: string } | { kind: 'edge'; id: string } | null

const STYLE: StylesheetStyle[] = [
  {
    selector: 'node',
    style: {
      'background-color': (n: NodeSingular) => n.data('color') as string,
      width: (n: NodeSingular) => n.data('size') as number,
      height: (n: NodeSingular) => n.data('size') as number,
      label: (n: NodeSingular) => n.data('label') as string,
      color: '#d4d4d8',
      'font-size': 10,
      'text-valign': 'bottom',
      'text-margin-y': 4,
      'text-outline-color': '#09090b',
      'text-outline-width': 2,
      'min-zoomed-font-size': 7,
      'border-width': 1,
      'border-color': '#09090b',
    },
  },
  { selector: 'node[type = "repeater"]', style: { shape: 'diamond' } },
  { selector: 'node[type = "room"]', style: { shape: 'round-rectangle' } },
  { selector: 'node[type = "sensor"]', style: { shape: 'triangle' } },
  { selector: 'node[type = "chat"]', style: { shape: 'ellipse' } },
  { selector: 'node[type = "unknown"]', style: { shape: 'hexagon' } },
  { selector: 'node[!resolved]', style: { opacity: 0.6, 'border-style': 'dashed', 'border-color': '#a1a1aa', 'border-width': 1 } },
  {
    selector: 'node[?self]',
    style: { 'border-width': 4, 'border-color': '#fafafa', 'font-weight': 'bold', color: '#fafafa', 'font-size': 12, 'z-index': 10 },
  },
  {
    selector: 'edge',
    style: {
      width: (e: EdgeSingular) => e.data('width') as number,
      'line-color': (e: EdgeSingular) => e.data('color') as string,
      'curve-style': 'bezier',
      opacity: 0.8,
    },
  },
  { selector: 'edge[?ambiguous]', style: { 'line-style': 'dashed', 'line-dash-pattern': [6, 4] } },
  { selector: 'node:selected', style: { 'overlay-color': '#34d399', 'overlay-opacity': 0.25, 'overlay-padding': 6 } },
  { selector: 'edge:selected', style: { 'overlay-color': '#34d399', 'overlay-opacity': 0.25, 'overlay-padding': 4, opacity: 1 } },
  { selector: '.faded', style: { opacity: 0.15 } },
]

function layoutOptions(name: LayoutName): LayoutOptions {
  if (name === 'concentric') {
    return {
      name: 'concentric',
      concentric: (n: NodeSingular) => n.data('rank') as number,
      levelWidth: () => 1,
      minNodeSpacing: 24,
      animate: false,
      fit: true,
      padding: 40,
    }
  }
  return {
    name: 'cose',
    animate: false,
    fit: true,
    padding: 40,
    nodeRepulsion: () => 9000,
    idealEdgeLength: () => 90,
    nodeOverlap: 12,
    gravity: 0.6,
    numIter: 1500,
    randomize: true,
  }
}

export default function TopologyPage() {
  const [since, setSince] = useState('24h')
  const [layout, setLayout] = useState<LayoutName>('cose')
  const [sel, setSel] = useState<Selection>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const cyRef = useRef<Core | null>(null)
  const idx = useContactIndex()

  const q = useQuery({ queryKey: qk.topology(since), queryFn: () => api.topology(since), staleTime: 60_000 })
  const topo = q.data

  const nodeById = useMemo(() => new Map((topo?.nodes ?? []).map((n) => [n.id, n])), [topo])
  const edgeById = useMemo(() => new Map((topo?.edges ?? []).map((e) => [edgeId(e), e])), [topo])
  const levels = useMemo(() => (topo ? hopLevels(topo) : new Map<string, number>()), [topo])
  const ambiguous = useMemo(() => Object.entries(topo?.ambiguous_prefixes ?? {}).sort((a, b) => a[0].localeCompare(b[0])), [topo])

  // Create cytoscape once.
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const cy = cytoscape({
      container: el,
      style: STYLE,
      minZoom: 0.15,
      maxZoom: 4,
      boxSelectionEnabled: false,
    })
    cy.on('tap', 'node', (evt) => setSel({ kind: 'node', id: (evt.target as NodeSingular).id() }))
    cy.on('tap', 'edge', (evt) => setSel({ kind: 'edge', id: (evt.target as EdgeSingular).id() }))
    cy.on('tap', (evt) => {
      if (evt.target === cy) setSel(null)
    })
    cyRef.current = cy
    return () => {
      cy.destroy()
      cyRef.current = null
    }
  }, [])

  // Load data and lay out.
  useEffect(() => {
    const cy = cyRef.current
    if (!cy || !topo) return
    cy.batch(() => {
      cy.elements().remove()
      cy.add(buildElements(topo))
    })
    cy.layout(layoutOptions(layout)).run()
  }, [topo, layout])

  // Reflect selection: highlight neighbourhood.
  useEffect(() => {
    const cy = cyRef.current
    if (!cy) return
    cy.elements().removeClass('faded').unselect()
    if (!sel) return
    const el = cy.getElementById(sel.id)
    if (el.empty()) return
    el.select()
    const keep = sel.kind === 'node' ? el.closedNeighborhood() : el.union(el.connectedNodes())
    cy.elements().not(keep).addClass('faded')
  }, [sel, topo])

  // Screen position of a node for the packet animation.
  const project = useCallback((id: string): [number, number] | null => {
    const node = cyRef.current?.getElementById(id)
    if (!node || node.empty()) return null
    const p = node.renderedPosition()
    return [p.x, p.y]
  }, [])

  const selNode: TopoNode | undefined = sel?.kind === 'node' ? nodeById.get(sel.id) : undefined
  const selEdge: TopoEdge | undefined = sel?.kind === 'edge' ? edgeById.get(sel.id) : undefined

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-zinc-800 bg-zinc-950 px-3 py-2">
        <h1 className="flex items-center gap-1.5 text-sm font-semibold text-zinc-100">
          <Network className="h-4 w-4 text-emerald-400" aria-hidden="true" /> Topology
        </h1>
        <label className="flex items-center gap-2 text-xs text-zinc-400">
          Window
          <Select className="w-32 py-1 text-xs" value={since} onChange={(e) => setSince(e.target.value)}>
            {TIME_WINDOWS.map((w) => (
              <option key={w.value} value={w.value}>
                {w.label}
              </option>
            ))}
          </Select>
        </label>
        <Segmented<LayoutName>
          label="Layout"
          value={layout}
          onChange={setLayout}
          options={[
            { value: 'cose', label: 'Force', title: 'Force-directed (cose)' },
            { value: 'concentric', label: 'Hops from self', title: 'Concentric rings by hop distance from this radio' },
          ]}
        />
        <div className="flex items-center gap-1">
          <IconButton label="Fit graph to view" onClick={() => cyRef.current?.fit(undefined, 40)} icon={<Maximize2 className="h-4 w-4" />} />
          <IconButton label="Reload topology" onClick={() => void q.refetch()} icon={<RefreshCw className="h-4 w-4" />} />
        </div>
        {q.isFetching && <Spinner size="xs" />}
        {topo && (
          <span className="ml-auto text-xs text-zinc-400">
            {topo.nodes.length} nodes · {topo.edges.length} links
          </span>
        )}
      </div>

      <div className="relative min-h-0 flex-1">
        {/* The library forces position:relative on its container, so the positioning lives on a wrapper. */}
        <div className="absolute inset-0 bg-zinc-950">
          <div ref={containerRef} className="h-full w-full" role="img" aria-label="Mesh topology graph. Use the node list in Nodes for a text view." />
        </div>

        {q.isError && (
          <div className="absolute inset-x-3 top-3 z-10">
            <ErrorBox error={q.error} title="Could not load topology" />
          </div>
        )}
        {topo && topo.nodes.length <= 1 && topo.edges.length === 0 && (
          <div className="absolute inset-0 z-10 flex items-center justify-center">
            <EmptyState title="No links inferred in this window" hint="Links are inferred from advert paths, repeater neighbour tables and traces. Widen the window or run a trace." />
          </div>
        )}

        <LivePackets project={project} className="right-3 bottom-3 max-w-[calc(100%-1.5rem)]" />

        <Legend />

        {ambiguous.length > 0 && (
          <details className="absolute bottom-3 left-3 z-10 max-h-[45%] w-72 max-w-[calc(100%-1.5rem)] overflow-y-auto rounded-lg border border-zinc-800 bg-zinc-900/95 text-xs shadow-xl backdrop-blur">
            <summary className="flex cursor-pointer items-center gap-1.5 px-3 py-2 font-medium text-amber-300">
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
              {ambiguous.length} ambiguous hop prefix{ambiguous.length === 1 ? '' : 'es'}
            </summary>
            <div className="space-y-2 border-t border-zinc-800 px-3 py-2">
              <p className="text-zinc-400">These path prefixes match several repeaters; links through them (dashed) were attributed to the most recently seen candidate.</p>
              <ul className="space-y-1.5">
                {ambiguous.map(([prefix, cands]) => (
                  <li key={prefix}>
                    <span className="font-mono text-amber-300">{prefix}</span>
                    <ul className="mt-0.5 ml-3 space-y-0.5">
                      {cands.map((k) => (
                        <li key={k} className="flex items-center gap-1.5">
                          <button type="button" className="truncate text-left text-zinc-200 hover:text-emerald-400" onClick={() => nodeById.has(k) && setSel({ kind: 'node', id: k })}>
                            {idx.byKey.get(k)?.name || k.slice(0, 12)}
                          </button>
                          <span className="font-mono text-[10px] text-zinc-500">{k.slice(0, 8)}</span>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </div>
          </details>
        )}
      </div>

      <Drawer open={!!selNode} onClose={() => setSel(null)} modal={false} title={selNode ? nodeTitle(selNode) : ''} subtitle={selNode ? <NodeTypeBadge type={selNode.type} /> : undefined}>
        {selNode && topo && <NodeDetails node={selNode} topo={topo} level={levels.get(selNode.id)} onSelectEdge={(id) => setSel({ kind: 'edge', id })} />}
      </Drawer>
      <Drawer open={!!selEdge} onClose={() => setSel(null)} modal={false} title="Link" subtitle={selEdge ? `${nodeLabel(nodeById.get(selEdge.source), selEdge.source)} ↔ ${nodeLabel(nodeById.get(selEdge.target), selEdge.target)}` : undefined}>
        {selEdge && topo && <EdgeDetails edge={selEdge} topo={topo} onSelectNode={(id) => setSel({ kind: 'node', id })} />}
      </Drawer>
    </div>
  )
}

function nodeLabel(n: TopoNode | undefined, id: string): string {
  if (n?.name) return n.name
  return id.startsWith('?') ? id.slice(1) : id.slice(0, 8)
}

function nodeTitle(n: TopoNode): string {
  return n.self ? `${n.name || 'This radio'} (self)` : nodeLabel(n, n.id)
}

function Legend() {
  const shapes: Record<string, string> = { chat: '●', repeater: '◆', room: '■', sensor: '▲' }
  return (
    <div className="absolute top-3 right-3 z-10 hidden w-44 space-y-2 rounded-lg border border-zinc-800 bg-zinc-900/95 p-3 text-[11px] text-zinc-300 shadow-xl backdrop-blur sm:block" aria-label="Legend">
      <p className="font-semibold text-zinc-100">Legend</p>
      <ul className="space-y-0.5">
        {NODE_TYPES.map((t) => (
          <li key={t.name} className="flex items-center gap-1.5">
            <span aria-hidden="true" style={{ color: NODE_COLOR[t.name] }}>
              {shapes[t.name]}
            </span>
            {t.label}
          </li>
        ))}
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" style={{ color: UNRESOLVED_COLOR }}>
            ⬢
          </span>
          Unresolved prefix
        </li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="inline-block h-2.5 w-2.5 rounded-full border-2 border-zinc-50" />
          This radio
        </li>
      </ul>
      <ul className="space-y-0.5 border-t border-zinc-800 pt-2">
        {(['good', 'fair', 'poor', 'unknown'] as const).map((l) => (
          <li key={l} className="flex items-center gap-1.5">
            <span aria-hidden="true" className="h-0.5 w-5" style={{ background: LEVEL_COLOR[l] }} />
            {l === 'good' ? 'SNR ≥ 5 dB' : l === 'fair' ? 'SNR −5…5 dB' : l === 'poor' ? 'SNR < −5 dB' : 'No SNR'}
          </li>
        ))}
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="w-5 border-t-2 border-dashed border-zinc-400" />
          Ambiguous prefix
        </li>
        <li className="text-zinc-400">Width = observation count</li>
      </ul>
    </div>
  )
}

function NodeDetails({ node, topo, level, onSelectEdge }: { node: TopoNode; topo: Topology; level: number | undefined; onSelectEdge: (id: string) => void }) {
  const links = topo.edges.filter((e) => e.source === node.id || e.target === node.id).sort((a, b) => b.count - a.count)
  const unresolved = node.id.startsWith('?')
  const hasLoc = typeof node.lat === 'number' && typeof node.lon === 'number' && !(node.lat === 0 && node.lon === 0)
  return (
    <div className="space-y-4">
      {unresolved && (
        <p className="rounded-md border border-amber-900/60 bg-amber-950/30 px-3 py-2 text-xs text-amber-200">
          This hop prefix does not match any known repeater or room server. It may be a node whose advert was never heard.
        </p>
      )}
      <KeyValueList
        items={[
          { k: unresolved ? 'Prefix' : 'Public key', v: <KeyPrefix value={unresolved ? node.id.slice(1) : node.id} chars={16} /> },
          { k: 'Last heard', v: <RelativeTime secs={node.last_seen} />, hidden: unresolved },
          { k: 'Hops from self', v: level === undefined ? 'not connected' : level },
          { k: 'Links', v: node.degree },
          { k: 'Adverts relayed', v: node.relayed },
          { k: 'Location', v: hasLoc ? `${node.lat?.toFixed(5)}, ${node.lon?.toFixed(5)}` : '—' },
        ]}
      />
      <div className="flex flex-wrap gap-3 text-sm">
        {!unresolved && !node.self && (
          <Link to={`/nodes/${node.id}`} className="inline-flex items-center gap-1 text-emerald-400 hover:underline">
            Open node <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        )}
        {node.self && (
          <Link to="/radio" className="inline-flex items-center gap-1 text-emerald-400 hover:underline">
            My radio <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        )}
        {hasLoc && (
          <Link to={`/map?focus=${node.id}`} className="text-zinc-300 hover:text-emerald-400 hover:underline">
            Show on map
          </Link>
        )}
      </div>
      <div>
        <h3 className="mb-1 text-xs font-semibold tracking-wide text-zinc-400 uppercase">Links</h3>
        {links.length === 0 ? (
          <p className="text-xs text-zinc-500">No links in this window.</p>
        ) : (
          <ul className="divide-y divide-zinc-800 rounded-md border border-zinc-800">
            {links.map((e) => {
              const other = e.source === node.id ? e.target : e.source
              const on = topo.nodes.find((n) => n.id === other)
              return (
                <li key={edgeId(e)}>
                  <button type="button" onClick={() => onSelectEdge(edgeId(e))} className="flex w-full items-center justify-between gap-2 px-2 py-1.5 text-left text-xs hover:bg-zinc-800/60">
                    <span className="min-w-0 truncate text-zinc-200">
                      {nodeLabel(on, other)}
                      {e.ambiguous && <span className="ml-1 text-amber-300">(ambiguous)</span>}
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      <span className="text-zinc-500">×{e.count}</span>
                      <SnrPill snr={e.snr} />
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}

function EdgeDetails({ edge, topo, onSelectNode }: { edge: TopoEdge; topo: Topology; onSelectNode: (id: string) => void }) {
  const amb = Object.entries(topo.ambiguous_prefixes ?? {}).filter(([, cands]) => cands.includes(edge.source) || cands.includes(edge.target))
  const end = (id: string) =>
    id.startsWith('?') ? (
      <button type="button" className="font-mono text-xs text-zinc-300 hover:text-emerald-400" onClick={() => onSelectNode(id)}>
        {id.slice(1)} (unresolved)
      </button>
    ) : (
      <span className="inline-flex items-center gap-2">
        <NodeName id={id} />
        <button type="button" className="text-[11px] text-zinc-500 hover:text-emerald-400" onClick={() => onSelectNode(id)}>
          select
        </button>
      </span>
    )
  return (
    <div className="space-y-4">
      <KeyValueList
        items={[
          { k: 'Endpoint A', v: end(edge.source) },
          { k: 'Endpoint B', v: end(edge.target) },
          { k: 'Observations', v: edge.count },
          { k: 'Last seen', v: <RelativeTime ms={edge.last_seen} /> },
          { k: 'SNR', v: <SnrPill snr={edge.snr} /> },
          {
            k: 'Sources',
            v: (
              <span className="inline-flex flex-wrap justify-end gap-1">
                {edge.sources.map((s) => (
                  <Badge key={s} tone={s === 'trace' ? 'emerald' : s === 'neighbor' ? 'sky' : s === 'direct' ? 'violet' : 'neutral'}>
                    {s}
                  </Badge>
                ))}
              </span>
            ),
          },
        ]}
      />
      <p className="text-xs text-zinc-400">
        Sources: <em>advert</em> = consecutive hops in a heard advert path, <em>neighbor</em> = a repeater's neighbour table, <em>trace</em> = a trace
        path, <em>direct</em> = heard zero-hop by this radio. SNR is the most recent measurement on this link, when one exists.
      </p>
      {edge.ambiguous && (
        <div className="rounded-md border border-amber-900/60 bg-amber-950/30 px-3 py-2 text-xs text-amber-200">
          <p className="font-medium">Ambiguous: a hop prefix on this link matches several nodes.</p>
          {amb.length > 0 && (
            <ul className="mt-1 space-y-0.5">
              {amb.map(([p, cands]) => (
                <li key={p}>
                  <span className="font-mono">{p}</span> → {cands.map((k) => topo.nodes.find((n) => n.id === k)?.name || k.slice(0, 8)).join(', ')}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}
