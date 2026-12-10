// Copyright (C) 2026 vavallee
// SPDX-License-Identifier: GPL-3.0-or-later

import { useState, type ReactNode } from 'react'
import { Button } from './Button'
import { Input } from './Field'
import { Modal } from './Modal'

export interface ConfirmDialogProps {
  open: boolean
  title: ReactNode
  body: ReactNode
  confirmLabel?: string
  danger?: boolean
  /** Require typing this exact text to enable the confirm button. */
  typeToConfirm?: string
  busy?: boolean
  onConfirm: () => void
  onCancel: () => void
}

export function ConfirmDialog({ open, title, body, confirmLabel = 'Confirm', danger, typeToConfirm, busy, onConfirm, onCancel }: ConfirmDialogProps) {
  const [typed, setTyped] = useState('')
  const ok = !typeToConfirm || typed === typeToConfirm
  const close = () => {
    setTyped('')
    onCancel()
  }
  return (
    <Modal
      open={open}
      onClose={close}
      title={title}
      size="sm"
      footer={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            disabled={!ok}
            loading={busy}
            onClick={() => {
              setTyped('')
              onConfirm()
            }}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm text-zinc-300">
        <div>{body}</div>
        {typeToConfirm && (
          <div className="space-y-1">
            <label className="block text-xs text-zinc-400">
              Type <span className="font-mono text-zinc-100">{typeToConfirm}</span> to confirm
              <Input className="mt-1" value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" data-autofocus />
            </label>
          </div>
        )}
      </div>
    </Modal>
  )
}
