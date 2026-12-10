// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import type { ExpressionSpecification, StyleSpecification } from 'maplibre-gl'
import { NODE_COLOR } from '../../lib/nodes'
import { LEVEL_COLOR } from '../../lib/signal'

const TILE_HOST = 'https://tile.openstreetmap.org/'

/** OpenStreetMap raster basemap, darkened by the raster paint properties
 * (swapping brightness min/max inverts luminance; the hue rotation restores
 * colours). No glyphs/sprites: every overlay is a circle or line layer, labels
 * live in HTML (popups and the side panel). */
export const BASEMAP_STYLE: StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: 'raster',
      tiles: [`${TILE_HOST}{z}/{x}/{y}.png`],
      tileSize: 256,
      maxzoom: 19,
      attribution:
        '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
    },
  },
  layers: [
    { id: 'background', type: 'background', paint: { 'background-color': '#09090b' } },
    {
      id: 'osm',
      type: 'raster',
      source: 'osm',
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

/** The tile server rejects requests without a Referer, and the app's own
 * Referrer-Policy is same-origin. Send the origin (never the path) to it. */
export function tileRequest(url: string): { url: string; referrerPolicy?: ReferrerPolicy } {
  return url.startsWith(TILE_HOST) ? { url, referrerPolicy: 'origin' } : { url }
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
