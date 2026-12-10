// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { api } from '../../api/client'
import { qk } from '../../api/queryKeys'
import { Button } from '../../components/Button'
import { ErrorBox } from '../../components/ErrorBox'
import { Field, Input, Segmented, Select, Textarea } from '../../components/Field'
import { Modal } from '../../components/Modal'
import { useToast } from '../../components/Toast'
import { NODE_TYPES } from '../../lib/nodes'

export function AddContactModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [mode, setMode] = useState<'uri' | 'manual'>('uri')
  const [uri, setUri] = useState('')
  const [key, setKey] = useState('')
  const [name, setName] = useState('')
  const [type, setType] = useState(1)
  const qc = useQueryClient()
  const toast = useToast()
  const navigate = useNavigate()

  const add = useMutation({
    mutationFn: () =>
      mode === 'uri' ? api.addContact({ uri: uri.trim() }) : api.addContact({ public_key: key.trim().toLowerCase(), name: name.trim(), type }),
    onSuccess: (c) => {
      void qc.invalidateQueries({ queryKey: qk.contactsAll })
      toast.success('Contact added', c.name || c.public_key.slice(0, 12))
      onClose()
      navigate(`/nodes/${c.public_key}`)
    },
  })

  const keyValid = /^[0-9a-fA-F]{64}$/.test(key.trim())
  const canSubmit = mode === 'uri' ? uri.trim().startsWith('meshcore://') : keyValid && name.trim().length > 0

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add contact"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!canSubmit} loading={add.isPending} onClick={() => add.mutate()}>
            Add to radio
          </Button>
        </>
      }
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          if (canSubmit) add.mutate()
        }}
      >
        <Segmented
          label="Add contact by"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'uri', label: 'meshcore:// URI' },
            { value: 'manual', label: 'Public key' },
          ]}
        />
        {mode === 'uri' ? (
          <Field label="Contact URI" hint="A shared contact card (meshcore://<advert hex>) or meshcore://contact/add?name=…&public_key=…&type=…">
            {(id, d) => <Textarea id={id} aria-describedby={d} value={uri} onChange={(e) => setUri(e.target.value)} placeholder="meshcore://…" className="font-mono text-xs" data-autofocus />}
          </Field>
        ) : (
          <>
            <Field label="Public key" hint="64 hex characters" error={key && !keyValid ? 'Must be 64 hex characters' : undefined}>
              {(id, d) => <Input id={id} aria-describedby={d} value={key} onChange={(e) => setKey(e.target.value)} className="font-mono text-xs" spellCheck={false} data-autofocus />}
            </Field>
            <Field label="Name">{(id) => <Input id={id} value={name} onChange={(e) => setName(e.target.value)} maxLength={32} />}</Field>
            <Field label="Type">
              {(id) => (
                <Select id={id} value={type} onChange={(e) => setType(Number(e.target.value))}>
                  {NODE_TYPES.map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
          </>
        )}
        <ErrorBox error={add.error} title="Could not add contact" />
      </form>
    </Modal>
  )
}
