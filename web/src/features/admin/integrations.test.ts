// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { REDACTED } from '../../api/types'
import { buildConfig, emptyForm, secretToSend } from './IntegrationsPanel'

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
