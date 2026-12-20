// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { describe, expect, it } from 'vitest'
import { COMPANION_FRAME_BYTES, MAX_REPORTED_PACKET_BYTES, PACKET_LIMIT_NOTE } from './packetLimit'

describe('packet size limit', () => {
  it('leaves room for the 3-byte push header in the 176-byte companion frame', () => {
    expect(COMPANION_FRAME_BYTES).toBe(176)
    expect(MAX_REPORTED_PACKET_BYTES).toBe(173)
  })
  it('names the limit in the user-facing note', () => {
    expect(PACKET_LIMIT_NOTE).toContain('173 bytes')
  })
  it('limits the claim to the raw packet log, not to message content', () => {
    expect(PACKET_LIMIT_NOTE).toContain('raw packet')
    expect(PACKET_LIMIT_NOTE).not.toMatch(/never sent|never reach/)
  })
})
