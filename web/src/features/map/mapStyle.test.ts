// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { basemapStyle, tileRequest } from './mapStyle'

const LOCAL = { tile_url: 'http://tiles.lan:8080/{z}/{x}/{y}.png', attribution: 'Local tiles' }

describe('basemapStyle', () => {
  it('draws the configured tile template with the configured attribution', () => {
    const source = basemapStyle(LOCAL).sources.basemap
    expect(source).toMatchObject({ type: 'raster', tiles: [LOCAL.tile_url], attribution: 'Local tiles' })
  })
})

describe('tileRequest', () => {
  const request = tileRequest(LOCAL.tile_url)

  it('sends only the origin as referrer to the configured tile host', () => {
    expect(request('http://tiles.lan:8080/3/1/2.png')).toEqual({ url: 'http://tiles.lan:8080/3/1/2.png', referrerPolicy: 'origin' })
  })

  it('leaves other hosts alone', () => {
    expect(request('https://tile.openstreetmap.org/3/1/2.png')).toEqual({ url: 'https://tile.openstreetmap.org/3/1/2.png' })
  })
})
