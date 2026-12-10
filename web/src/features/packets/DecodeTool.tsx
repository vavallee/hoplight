// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useMutation } from '@tanstack/react-query'
import { Binary } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../api/client'
import { Button } from '../../components/Button'
import { Card } from '../../components/Card'
import { ErrorBox } from '../../components/ErrorBox'
import { Field, Textarea } from '../../components/Field'
import { cleanHex, isValidHex } from '../../lib/hexdump'
import { DissectionView } from './Dissection'

/** Paste a raw packet as hex and have the server dissect it. Nothing is
 * stored or transmitted. */
export function DecodeTool() {
  const [hex, setHex] = useState('')
  const clean = cleanHex(hex)
  const valid = isValidHex(hex) && clean.length <= 1024
  const decode = useMutation({ mutationFn: (h: string) => api.decodePacket(h) })
  const err = hex && !valid ? (clean.length > 1024 ? 'At most 512 bytes' : 'Enter an even number of hex digits') : undefined
  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
      <Card title="Decode packet" subtitle="Paste a raw over-the-air packet (hex). Decoded on the server with the configured channel keys.">
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (valid) decode.mutate(clean)
          }}
        >
          <Field label="Packet hex" error={err} hint={valid ? `${clean.length / 2} bytes` : 'Whitespace, colons and 0x prefixes are ignored.'}>
            {(id, d) => (
              <Textarea
                id={id}
                aria-describedby={d}
                value={hex}
                onChange={(e) => setHex(e.target.value)}
                rows={8}
                spellCheck={false}
                className="font-mono text-xs"
                placeholder="11 00 4a 7f …"
              />
            )}
          </Field>
          <div className="flex gap-2">
            <Button type="submit" variant="primary" icon={<Binary className="h-4 w-4" />} disabled={!valid} loading={decode.isPending}>
              Decode
            </Button>
            <Button
              onClick={() => {
                setHex('')
                decode.reset()
              }}
              disabled={!hex}
            >
              Clear
            </Button>
          </div>
        </form>
      </Card>
      <Card title="Dissection">
        <ErrorBox error={decode.error} title="Decode failed" />
        {decode.data ? <DissectionView d={decode.data} rawHex={decode.variables} /> : !decode.error && <p className="text-sm text-zinc-500">Results appear here.</p>}
      </Card>
    </div>
  )
}
