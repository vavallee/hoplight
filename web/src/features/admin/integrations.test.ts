// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { REDACTED } from '../../api/types'
import { buildConfig, emptyForm, isValidRegion, isValidTopicRoot, secretToSend } from './IntegrationsPanel'

describe('integration secret handling', () => {
  it('sends the redaction placeholder back to keep a stored secret', () => {
    expect(secretToSend({ secret: '', hasStoredSecret: true, clearSecret: false })).toBe(REDACTED)
  })
  it('sends a newly typed secret', () => {
    expect(secretToSend({ secret: 'new', hasStoredSecret: true, clearSecret: false })).toBe('new')
  })
  it('omits the secret to clear it or when none was stored', () => {
    expect(secretToSend({ secret: '', hasStoredSecret: true, clearSecret: true })).toBeUndefined()
    expect(secretToSend({ secret: '', hasStoredSecret: false, clearSecret: false })).toBeUndefined()
  })
})

describe('metrics exporter configs', () => {
  it('InfluxDB 2 sends bucket, org and the token', () => {
    const f = { ...emptyForm('influxdb'), url: 'http://influx:8086 ', bucket: 'mesh', org: 'home', secret: 'tok' }
    expect(buildConfig(f)).toEqual({ url: 'http://influx:8086', bucket: 'mesh', org: 'home', token: 'tok' })
  })
  it('InfluxDB 1 sends the secret as a password only with a username', () => {
    const v1 = { ...emptyForm('influxdb'), influxApi: 'v1' as const, url: 'http://i:8086', database: 'mesh', secret: 's' }
    expect(buildConfig(v1)).toEqual({ url: 'http://i:8086', database: 'mesh', token: 's' })
    expect(buildConfig({ ...v1, username: 'u' })).toEqual({ url: 'http://i:8086', database: 'mesh', username: 'u', password: 's' })
  })
  it('PostgreSQL sends a numeric port, the user and chosen measurements', () => {
    const f = { ...emptyForm('postgres'), host: 'db', port: '5433', database: 'm', username: 'u', secret: 'pw', measurements: ['radio'] }
    expect(buildConfig(f)).toEqual({ measurements: ['radio'], host: 'db', port: 5433, database: 'm', user: 'u', password: 'pw', sslmode: 'require' })
  })
})

describe('community feed', () => {
  const feed = { ...emptyForm('community'), broker: ' wss://mqtt.example:443 ', iata: ' yhz ' }

  it('omits the topic root when none is set, so the server default applies', () => {
    expect(buildConfig(feed)).toEqual({ events: ['packet.rx'], broker: 'wss://mqtt.example:443', iata: 'YHZ' })
  })
  it('sends a topic root', () => {
    expect(buildConfig({ ...feed, topic_root: ' testnet ' })).toMatchObject({ topic_root: 'testnet' })
  })
  it.each(['YHZ', 'north-1', 'Halifax Harbour'])('accepts the region %s', (r) => expect(isValidRegion(r)).toBe(true))
  it.each(['', '  ', 'YH+', '#', 'YHZ/ns', 'A'.repeat(33), 'YH\u0000'])('rejects the region %j', (r) => expect(isValidRegion(r)).toBe(false))
  it.each(['', 'meshcore', 'mesh/test'])('accepts the topic root %j', (r) => expect(isValidTopicRoot(r)).toBe(true))
  it.each(['/mesh', 'mesh/', 'mesh//test', 'mesh/#', 'a+b', 'a'.repeat(65)])('rejects the topic root %j', (r) => expect(isValidTopicRoot(r)).toBe(false))
})
