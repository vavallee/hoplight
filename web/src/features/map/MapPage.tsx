// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import 'maplibre-gl/dist/maplibre-gl.css'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import {
  AttributionControl,
  LngLatBounds,
  Map as MapLibre,
  NavigationControl,
  Popup,
  ScaleControl,
  setWorkerUrl,
  type GeoJSONSource,
  type MapLayerMouseEvent,
} from 'maplibre-gl'
import type { Feature, FeatureCollection, LineString, Point } from 'geojson'
import clsx from 'clsx'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, ExternalLink, Layers, MapPinOff, Network as NetworkIcon } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { api } from '../../api/client'
import { useAllContacts, useRadio } from '../../api/hooks'
import { qk } from '../../api/queryKeys'
import type { Contact, NodeTypeName } from '../../api/types'
import { useAuth } from '../../auth/AuthContext'
import { NodeTypeBadge } from '../../components/Badge'
import { KeyPrefix } from '../../components/CopyText'
import { EmptyState } from '../../components/EmptyState'
import { Checkbox, Select, Switch } from '../../components/Field'
import { KeyValueList } from '../../components/KeyValue'
import { Drawer } from '../../components/Modal'
import { RelativeTime } from '../../components/RelativeTime'
import { RssiPill, SnrPill } from '../../components/SignalPill'
import { Spinner } from '../../components/Spinner'
import { coord, TIME_WINDOWS, windowToMs } from '../../lib/format'
import { NODE_COLOR, NODE_TYPES, typeNameOf } from '../../lib/nodes'
import { LEVEL_COLOR } from '../../lib/signal'
import { useUnits } from '../../lib/units'
import { LivePackets } from '../live/LivePackets'
import { basemapStyle, LINK_COLOR_EXPR, LINK_WIDTH_EXPR, NODE_COLOR_EXPR, NODE_OPACITY_EXPR, NODE_RADIUS_EXPR, tileRequest } from './mapStyle'

setWorkerUrl(workerUrl)

interface NodeProps {
  key: string
  name: string
  type: NodeTypeName
  age_h: number
  self: boolean
}

interface LinkProps {
  count: number
  snr?: number
  ambiguous: boolean
}

const EMPTY_FC: FeatureCollection = { type: 'FeatureCollection', features: [] }

function hasCoords(lat: number | null | undefined, lon: number | null | undefined): lat is number {
  return typeof lat === 'number' && typeof lon === 'number' && !(lat === 0 && lon === 0) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
}

export default function MapPage() {
  const tiles = useAuth().me!.map
  const [units] = useUnits()
  const [params, setParams] = useSearchParams()
  const focus = params.get('focus')?.toLowerCase() ?? null

  const [since, setSince] = useState('168h')
  const [types, setTypes] = useState<Set<NodeTypeName>>(() => new Set(['chat', 'repeater', 'room', 'sensor', 'unknown']))
  const [showLinks, setShowLinks] = useState(false)
  // The filters would cover half of a phone screen, so start closed there.
  const [panelOpen, setPanelOpen] = useState(() => window.matchMedia?.('(min-width: 640px)').matches ?? true)
  const [selected, setSelected] = useState<string | null>(focus)
  const [mapError, setMapError] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)

  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibre | null>(null)
  const fittedRef = useRef(false)
  const focusedRef = useRef<string | null>(null)

  const contactsQ = useAllContacts()
  const radioQ = useRadio()
  const self = radioQ.data?.state.self
  const topoQ = useQuery({ queryKey: qk.topology(since), queryFn: () => api.topology(since), enabled: showLinks, staleTime: 60_000 })

  const contacts = contactsQ.data
  const byKey = useMemo(() => new Map((contacts ?? []).map((c) => [c.public_key, c])), [contacts])

  // Nodes with a usable location, after type + recency filters.
  const { nodeFc, located, total } = useMemo(() => {
    const now = Date.now()
    const cutoff = now - windowToMs(since)
    const list = contacts ?? []
    const feats: Feature<Point, NodeProps>[] = []
    let locatedCount = 0
    for (const c of list) {
      if (!hasCoords(c.lat, c.lon)) continue
      locatedCount++
      if (c.public_key === self?.public_key) continue
      const t = typeNameOf(c.type)
      if (!types.has(t)) continue
      if (c.last_seen * 1000 < cutoff) continue
      feats.push({
        type: 'Feature',
        id: c.public_key,
        geometry: { type: 'Point', coordinates: [c.lon as number, c.lat] },
        properties: { key: c.public_key, name: c.name, type: t, age_h: Math.max(0, (now - c.last_seen * 1000) / 3_600_000), self: false },
      })
    }
    if (self && hasCoords(self.lat, self.lon)) {
      feats.push({
        type: 'Feature',
        id: self.public_key,
        geometry: { type: 'Point', coordinates: [self.lon, self.lat] },
        properties: { key: self.public_key, name: self.name, type: typeNameOf(self.adv_type), age_h: 0, self: true },
      })
    }
    return { nodeFc: { type: 'FeatureCollection', features: feats } as FeatureCollection<Point, NodeProps>, located: locatedCount, total: list.length }
  }, [contacts, self, since, types])

  // Inferred links whose endpoints both have coordinates.
  const linkFc = useMemo<FeatureCollection<LineString, LinkProps>>(() => {
    const topo = topoQ.data
    if (!showLinks || !topo) return { type: 'FeatureCollection', features: [] }
    const pos = new Map<string, [number, number]>()
    for (const n of topo.nodes) {
      if (hasCoords(n.lat, n.lon)) pos.set(n.id, [n.lon as number, n.lat])
      else if (n.self && self && hasCoords(self.lat, self.lon)) pos.set(n.id, [self.lon, self.lat])
      else {
        const c = byKey.get(n.id)
        if (c && hasCoords(c.lat, c.lon)) pos.set(n.id, [c.lon as number, c.lat])
      }
    }
    const visible = new Set(nodeFc.features.map((f) => f.properties.key))
    const feats: Feature<LineString, LinkProps>[] = []
    for (const e of topo.edges) {
      const a = pos.get(e.source)
      const b = pos.get(e.target)
      if (!a || !b) continue
      if (!visible.has(e.source) && !visible.has(e.target)) continue
      const props: LinkProps = { count: e.count, ambiguous: !!e.ambiguous }
      if (typeof e.snr === 'number') props.snr = e.snr
      feats.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [a, b] }, properties: props })
    }
    return { type: 'FeatureCollection', features: feats }
  }, [topoQ.data, showLinks, self, byKey, nodeFc])

  // Screen position of a node for the packet animation.
  const project = useCallback(
    (id: string): [number, number] | null => {
      const map = mapRef.current
      const n = id === self?.public_key ? self : byKey.get(id)
      if (!map || !n || !hasCoords(n.lat, n.lon)) return null
      const p = map.project([n.lon as number, n.lat])
      return [p.x, p.y]
    },
    [byKey, self],
  )

  // --- map lifecycle ---------------------------------------------------------
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    let map: MapLibre
    try {
      map = new MapLibre({
        container: el,
        style: basemapStyle(tiles),
        transformRequest: tileRequest(tiles.tile_url),
        center: [0, 20],
        zoom: 1.5,
        attributionControl: false,
        maxPitch: 0,
        dragRotate: false,
      })
    } catch (err) {
      setMapError(err instanceof Error ? err.message : 'WebGL is not available')
      return
    }
    mapRef.current = map
    map.addControl(new AttributionControl({ compact: true }), 'bottom-right')
    map.addControl(new NavigationControl({ showCompass: false }), 'top-right')
    map.addControl(new ScaleControl({ unit: units }), 'bottom-left')
    map.touchZoomRotate.disableRotation()

    const hover = new Popup({ closeButton: false, closeOnClick: false, offset: 10 })

    map.on('load', () => {
      map.addSource('links', { type: 'geojson', data: EMPTY_FC })
      map.addSource('nodes', { type: 'geojson', data: EMPTY_FC, promoteId: 'key' })
      map.addLayer({
        id: 'links-solid',
        type: 'line',
        source: 'links',
        filter: ['!', ['get', 'ambiguous']],
        layout: { 'line-cap': 'round' },
        paint: { 'line-color': LINK_COLOR_EXPR, 'line-width': LINK_WIDTH_EXPR, 'line-opacity': 0.75 },
      })
      map.addLayer({
        id: 'links-dashed',
        type: 'line',
        source: 'links',
        filter: ['get', 'ambiguous'],
        paint: { 'line-color': LINK_COLOR_EXPR, 'line-width': LINK_WIDTH_EXPR, 'line-opacity': 0.75, 'line-dasharray': [2, 2] },
      })
      map.addLayer({
        id: 'nodes-halo',
        type: 'circle',
        source: 'nodes',
        // feature-state is not allowed in filters, so the halo is always
        // drawn and made visible through paint properties instead.
        paint: {
          'circle-radius': ['+', NODE_RADIUS_EXPR, 5],
          'circle-color': 'rgba(0,0,0,0)',
          'circle-stroke-width': 2,
          'circle-stroke-opacity': [
            'case',
            ['boolean', ['get', 'self'], false],
            1,
            ['boolean', ['feature-state', 'selected'], false],
            1,
            0,
          ],
          'circle-stroke-color': ['case', ['boolean', ['get', 'self'], false], '#fafafa', '#34d399'],
        },
      })
      map.addLayer({
        id: 'nodes',
        type: 'circle',
        source: 'nodes',
        paint: {
          'circle-radius': NODE_RADIUS_EXPR,
          'circle-color': NODE_COLOR_EXPR,
          'circle-opacity': NODE_OPACITY_EXPR,
          'circle-stroke-width': ['case', ['boolean', ['feature-state', 'selected'], false], 2, 1],
          'circle-stroke-color': ['case', ['boolean', ['feature-state', 'selected'], false], '#fafafa', '#09090b'],
        },
      })
      setLoaded(true)
    })

    const onEnter = (e: MapLayerMouseEvent) => {
      map.getCanvas().style.cursor = 'pointer'
      const f = e.features?.[0]
      if (!f || f.geometry.type !== 'Point') return
      const p = f.properties as Partial<NodeProps>
      const div = document.createElement('div')
      const strong = document.createElement('strong')
      strong.textContent = p.name || String(p.key ?? '').slice(0, 8)
      div.appendChild(strong)
      const sub = document.createElement('div')
      sub.style.color = '#a1a1aa'
      sub.textContent = p.self ? 'this radio' : String(p.type ?? '')
      div.appendChild(sub)
      hover.setLngLat(f.geometry.coordinates as [number, number]).setDOMContent(div).addTo(map)
    }
    const onLeave = () => {
      map.getCanvas().style.cursor = ''
      hover.remove()
    }
    const onClick = (e: MapLayerMouseEvent) => {
      const key = (e.features?.[0]?.properties as Partial<NodeProps> | undefined)?.key
      if (key) setSelected(key)
    }
    map.on('mouseenter', 'nodes', onEnter)
    map.on('mouseleave', 'nodes', onLeave)
    map.on('click', 'nodes', onClick)
    map.on('error', (e) => {
      // Tile fetch failures are routine (offline); only surface fatal ones.
      if (e.error && /webgl/i.test(e.error.message)) setMapError(e.error.message)
    })

    return () => {
      hover.remove()
      map.remove()
      mapRef.current = null
      setLoaded(false)
    }
  }, [tiles, units])

  // Push node data.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !loaded) return
    ;(map.getSource('nodes') as GeoJSONSource | undefined)?.setData(nodeFc)
    if (!fittedRef.current && nodeFc.features.length > 0 && !focus) {
      fittedRef.current = true
      if (nodeFc.features.length === 1) {
        map.jumpTo({ center: nodeFc.features[0].geometry.coordinates as [number, number], zoom: 11 })
      } else {
        const b = new LngLatBounds()
        for (const f of nodeFc.features) b.extend(f.geometry.coordinates as [number, number])
        map.fitBounds(b, { padding: 60, maxZoom: 13, duration: 0 })
      }
    }
  }, [nodeFc, loaded, focus])

  // Push link data.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !loaded) return
    ;(map.getSource('links') as GeoJSONSource | undefined)?.setData(linkFc)
  }, [linkFc, loaded])

  // Selection highlight via feature-state.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !loaded || !selected) return
    map.setFeatureState({ source: 'nodes', id: selected }, { selected: true })
    return () => {
      if (map.getSource('nodes')) map.setFeatureState({ source: 'nodes', id: selected }, { selected: false })
    }
  }, [selected, loaded, nodeFc])

  // ?focus=<key>: fly to the node once contacts are known.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !loaded || !focus || focusedRef.current === focus) return
    const c = byKey.get(focus)
    const coords: [number, number] | null =
      c && hasCoords(c.lat, c.lon) ? [c.lon as number, c.lat] : self && self.public_key === focus && hasCoords(self.lat, self.lon) ? [self.lon, self.lat] : null
    if (!coords) return
    focusedRef.current = focus
    fittedRef.current = true
    setSelected(focus)
    map.flyTo({ center: coords, zoom: Math.max(map.getZoom(), 12), duration: 800 })
  }, [focus, loaded, byKey, self])

  const closePanel = useCallback(() => {
    setSelected(null)
    if (params.has('focus')) {
      const next = new URLSearchParams(params)
      next.delete('focus')
      setParams(next, { replace: true })
    }
  }, [params, setParams])

  const toggleType = (t: NodeTypeName, on: boolean) =>
    setTypes((prev) => {
      const next = new Set(prev)
      if (on) next.add(t)
      else next.delete(t)
      return next
    })

  const selectedContact: Contact | undefined = selected ? byKey.get(selected) : undefined
  const selectedIsSelf = !!selected && selected === self?.public_key

  if (mapError) {
    return (
      <div className="flex h-full items-center justify-center">
        <EmptyState icon={<MapPinOff className="h-8 w-8" />} title="The map cannot be displayed" hint={`MapLibre needs WebGL, which this browser could not provide (${mapError}). The Nodes and Topology views work without it.`} />
      </div>
    )
  }

  return (
    <div className="relative h-full w-full">
      {/* The library forces position:relative on its container, so the positioning lives on a wrapper. */}
      <div className="absolute inset-0">
        <div ref={containerRef} className="h-full w-full" role="region" aria-label="Map of mesh nodes" />
      </div>

      <LivePackets project={project} className="bottom-3 left-1/2 w-max max-w-[calc(100%-1.5rem)] -translate-x-1/2" />

      {/* Filter panel */}
      <div className={clsx('absolute top-3 left-3 z-10 max-h-[calc(100%-1.5rem)] max-w-[calc(100%-5rem)] space-y-3 overflow-y-auto rounded-lg border border-zinc-800 bg-zinc-900/95 p-3 text-sm shadow-xl backdrop-blur', panelOpen && 'w-60')}>
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-sm font-semibold text-zinc-100">
            <button type="button" onClick={() => setPanelOpen(!panelOpen)} aria-expanded={panelOpen} className="flex items-center gap-1.5">
              <Layers className="h-4 w-4 text-emerald-400" aria-hidden="true" /> Map
              <ChevronDown className={clsx('h-3.5 w-3.5 text-zinc-400 transition-transform', panelOpen && 'rotate-180')} aria-hidden="true" />
            </button>
          </h1>
          {(contactsQ.isLoading || (showLinks && topoQ.isFetching)) && <Spinner size="xs" />}
        </div>
        {panelOpen && (
          <>
        <fieldset className="space-y-1.5">
          <legend className="mb-1 text-xs font-medium text-zinc-400">Node types</legend>
          {NODE_TYPES.map((t) => (
            <Checkbox
              key={t.name}
              checked={types.has(t.name)}
              onChange={(v) => toggleType(t.name, v)}
              label={
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className="h-2.5 w-2.5 rounded-full" style={{ background: NODE_COLOR[t.name] }} />
                  {t.label}
                </span>
              }
            />
          ))}
        </fieldset>
        <label className="block text-xs font-medium text-zinc-400">
          Heard within
          <Select className="mt-1" value={since} onChange={(e) => setSince(e.target.value)}>
            {TIME_WINDOWS.map((w) => (
              <option key={w.value} value={w.value}>
                {w.label}
              </option>
            ))}
          </Select>
        </label>
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-300">
            <NetworkIcon className="h-3.5 w-3.5" aria-hidden="true" /> Inferred links
          </span>
          <Switch checked={showLinks} onChange={setShowLinks} label="Show inferred links" />
        </div>
        {showLinks && (
          <div className="space-y-1 text-[11px] text-zinc-400">
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              {(['good', 'fair', 'poor', 'unknown'] as const).map((l) => (
                <span key={l} className="inline-flex items-center gap-1">
                  <span aria-hidden="true" className="h-0.5 w-4" style={{ background: LEVEL_COLOR[l] }} />
                  {l === 'good' ? 'SNR ≥ 5' : l === 'fair' ? '−5…5' : l === 'poor' ? '< −5' : 'no SNR'}
                </span>
              ))}
            </div>
            <p>Dashed: hop prefix is ambiguous. Links come from advert paths, neighbour tables and traces since the window start.</p>
            {topoQ.isError && <p className="text-red-400">Could not load topology.</p>}
          </div>
        )}
        <p className="border-t border-zinc-800 pt-2 text-xs text-zinc-400">
          Showing {nodeFc.features.length} · {located} of {total} nodes have a location
        </p>
          </>
        )}
      </div>

      {contactsQ.isSuccess && located === 0 && !(self && hasCoords(self.lat, self.lon)) && (
        <div className="pointer-events-none absolute inset-x-0 bottom-10 z-10 flex justify-center">
          <p className="rounded-md border border-zinc-800 bg-zinc-900/95 px-3 py-2 text-xs text-zinc-300">No node has advertised a location yet.</p>
        </div>
      )}

      <Drawer
        open={!!selected && (!!selectedContact || selectedIsSelf)}
        onClose={closePanel}
        modal={false}
        title={selectedIsSelf ? self?.name || 'This radio' : selectedContact?.name || selected?.slice(0, 8) || ''}
        subtitle={selectedIsSelf ? 'This radio' : selectedContact ? <NodeTypeBadge type={selectedContact.type} /> : undefined}
      >
        {selectedIsSelf && self ? (
          <div className="space-y-4">
            <KeyValueList
              items={[
                { k: 'Public key', v: <KeyPrefix value={self.public_key} chars={16} /> },
                { k: 'Latitude', v: coord(self.lat) },
                { k: 'Longitude', v: coord(self.lon) },
              ]}
            />
            <Link to="/radio" className="inline-flex items-center gap-1 text-sm text-emerald-400 hover:underline">
              Radio settings <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        ) : selectedContact ? (
          <NodeSummary c={selectedContact} />
        ) : null}
      </Drawer>
    </div>
  )
}

function NodeSummary({ c }: { c: Contact }) {
  return (
    <div className="space-y-4">
      <KeyValueList
        items={[
          { k: 'Public key', v: <KeyPrefix value={c.public_key} chars={16} /> },
          { k: 'Last heard', v: <RelativeTime secs={c.last_seen} /> },
          { k: 'First seen', v: <RelativeTime secs={c.first_seen} /> },
          { k: 'SNR', v: <SnrPill snr={c.last_snr} /> },
          { k: 'RSSI', v: <RssiPill rssi={c.last_rssi} /> },
          { k: 'Hops', v: c.last_hops ?? '—' },
          { k: 'Out path', v: c.out_path_len < 0 ? 'flood (unknown)' : c.out_path_len === 0 ? 'direct' : `${c.out_path_len} hop(s)` },
          { k: 'Location', v: `${coord(c.lat)}, ${coord(c.lon)}` },
          { k: 'On radio', v: c.on_radio ? 'yes' : 'no' },
          { k: 'Favourite', v: c.favorite ? 'yes' : 'no', hidden: !c.favorite },
        ]}
      />
      {c.notes && <p className="rounded-md border border-zinc-800 bg-zinc-950 p-2 text-xs whitespace-pre-wrap text-zinc-300">{c.notes}</p>}
      <div className="flex flex-wrap gap-3 text-sm">
        <Link to={`/nodes/${c.public_key}`} className="inline-flex items-center gap-1 text-emerald-400 hover:underline">
          Open node <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
        <Link to="/topology" className="inline-flex items-center gap-1 text-zinc-300 hover:text-emerald-400 hover:underline">
          Topology
        </Link>
      </div>
    </div>
  )
}
