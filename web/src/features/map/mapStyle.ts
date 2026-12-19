// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { ExpressionSpecification, StyleSpecification } from 'maplibre-gl'
import type { MapSettings } from '../../api/types'
import { NODE_COLOR } from '../../lib/nodes'
import { LEVEL_COLOR } from '../../lib/signal'

/** Raster basemap from the configured tile server, darkened by the raster
 * paint properties (swapping brightness min/max inverts luminance; the hue rotation restores
 * colours). No glyphs/sprites: every overlay is a circle or line layer, labels
 * live in HTML (popups and the side panel). */
export function basemapStyle(tiles: MapSettings): StyleSpecification {
  return {
    version: 8,
    sources: {
      basemap: {
        type: 'raster',
        tiles: [tiles.tile_url],
        tileSize: 256,
        maxzoom: 19,
        attribution: tiles.attribution,
      },
    },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': '#09090b' } },
      {
        id: 'basemap',
        type: 'raster',
        source: 'basemap',
        paint: {
          'raster-brightness-min': 0.85,
          'raster-brightness-max': 0.05,
          'raster-hue-rotate': 180,
          'raster-saturation': -0.6,
          'raster-contrast': 0.1,
        },
      },
    ],
  }
}

/** The tile server may reject requests without a Referer, and the app's own
 * Referrer-Policy is same-origin. Send the origin (never the path) to it. */
export function tileRequest(tileUrl: string): (url: string) => { url: string; referrerPolicy?: ReferrerPolicy } {
  const origin = new URL(tileUrl).origin + '/'
  return (url) => (url.startsWith(origin) ? { url, referrerPolicy: 'origin' } : { url })
}

/** Node colour by type_name property. */
export const NODE_COLOR_EXPR: ExpressionSpecification = [
  'match',
  ['get', 'type'],
  'chat',
  NODE_COLOR.chat,
  'repeater',
  NODE_COLOR.repeater,
  'room',
  NODE_COLOR.room,
  'sensor',
  NODE_COLOR.sensor,
  NODE_COLOR.unknown,
]

/** Radius shrinks with age (hours since last heard). */
export const NODE_RADIUS_EXPR: ExpressionSpecification = [
  'case',
  ['boolean', ['get', 'self'], false],
  8,
  ['interpolate', ['linear'], ['get', 'age_h'], 0, 7, 24, 5.5, 168, 4, 720, 3],
]

/** Opacity fades with age. */
export const NODE_OPACITY_EXPR: ExpressionSpecification = ['interpolate', ['linear'], ['get', 'age_h'], 0, 1, 24, 0.85, 168, 0.5, 720, 0.25]

/** SNR thresholds match lib/signal snrLevel: >= 5 good, -5..5 fair, < -5 poor. */
export const LINK_COLOR_EXPR: ExpressionSpecification = [
  'case',
  ['!', ['has', 'snr']],
  LEVEL_COLOR.unknown,
  ['step', ['get', 'snr'], LEVEL_COLOR.poor, -5, LEVEL_COLOR.fair, 5, LEVEL_COLOR.good],
]

export const LINK_WIDTH_EXPR: ExpressionSpecification = ['interpolate', ['linear'], ['ln', ['+', 1, ['get', 'count']]], 0, 1, 5, 4]
