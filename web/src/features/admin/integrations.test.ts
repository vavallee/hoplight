// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { REDACTED } from '../../api/types'
import { secretToSend } from './IntegrationsPanel'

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
